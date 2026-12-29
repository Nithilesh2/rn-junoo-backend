const mongoose = require("mongoose");
const FuelEntry = require("../models/FuelEntry");
const ReserveEvent = require("../models/ReserveEvent");
const Vehicle = require("../models/Vehicle");
const {
  calculateMileage,
  calculateReserveToReserveMileage,
  calculateCheckpointMileage,
  calculateReserveDistanceInsights,
} = require("../services/mileageService");

const ALLOWED_FUEL_TYPES = ["petrol", "diesel", "cng"];
const ALLOWED_FUEL_LEVEL_CHECKPOINTS = ["reserve", "approx_1l", "approx_2l"];
const VEHICLE_POPULATE_FIELDS = "type brand model registrationNumber";

const isValidObjectId = (id) =>
  typeof id === "string" &&
  /^[0-9a-fA-F]{24}$/.test(id) &&
  mongoose.Types.ObjectId.isValid(id);

const getAuthenticatedUserId = (req) =>
  req.user && typeof req.user.sub === "string" ? req.user.sub.trim() : "";

const parseFiniteNumber = (value) => {
  if (
    value === undefined ||
    value === null ||
    typeof value === "boolean" ||
    typeof value === "object" ||
    (typeof value === "string" && value.trim() === "")
  ) {
    return null;
  }

  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};

const parseValidDate = (value) => {
  if (
    value === undefined ||
    value === null ||
    typeof value === "boolean" ||
    (typeof value === "string" && value.trim() === "") ||
    (typeof value !== "string" &&
      typeof value !== "number" &&
      !(value instanceof Date))
  ) {
    return null;
  }

  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
};

const getPlainBody = (req) =>
  req.body && typeof req.body === "object" && !Array.isArray(req.body)
    ? req.body
    : {};

const parseFuelLevelCheckpoint = (value) => {
  if (value === undefined || value === null || value === "") {
    return { ok: true, value: null };
  }
  if (typeof value !== "string") {
    return {
      ok: false,
      message:
        "Fuel level checkpoint must be one of: reserve, approx_1l, approx_2l",
    };
  }
  const normalized = value.trim().toLowerCase();
  if (!ALLOWED_FUEL_LEVEL_CHECKPOINTS.includes(normalized)) {
    return {
      ok: false,
      message:
        "Fuel level checkpoint must be one of: reserve, approx_1l, approx_2l",
    };
  }
  return { ok: true, value: normalized };
};

const parseReserveDistanceKm = (value) => {
  if (value === undefined || value === null || value === "") {
    return { ok: true, value: null };
  }
  const parsed = parseFiniteNumber(value);
  if (parsed === null || parsed < 0) {
    return {
      ok: false,
      message: "Reserve distance (km) must be a valid non-negative number",
    };
  }
  return { ok: true, value: parsed };
};

const calculateUnitPrice = (amount, quantity) =>
  Number((amount / quantity).toFixed(2));

/**
 * Recalculates a vehicle's latest odometer from remaining fuel entries when
 * the entry that matched vehicle.odometer was lowered, moved, or deleted.
 * Never overwrites a newer concurrent reading (guarded by expectedOdometer).
 */
const recalculateVehicleOdometerIfNeeded = async ({
  vehicleId,
  userId,
  expectedOdometer,
}) => {
  const highestRemaining = await FuelEntry.findOne({
    userId,
    vehicleId,
  })
    .sort({ odometer: -1 })
    .select("odometer")
    .lean();

  if (!highestRemaining || !Number.isFinite(highestRemaining.odometer)) {
    return;
  }

  if (highestRemaining.odometer < expectedOdometer) {
    await Vehicle.findOneAndUpdate(
      {
        _id: vehicleId,
        userId,
        odometer: expectedOdometer,
      },
      { $set: { odometer: highestRemaining.odometer } }
    );
  }
};

const addFuelEntry = async (req, res) => {
  try {
    const body = getPlainBody(req);
    const hasOwn = (key) => Object.prototype.hasOwnProperty.call(body, key);

    const {
      vehicleId,
      fuelType,
      date,
      odometer,
      quantity,
      amount,
      isFullTank,
      fuelLevelCheckpoint,
      reserveDistanceKm,
      fuelStation,
      notes,
    } = body;

    // Validate required fields
    if (
      vehicleId === undefined ||
      vehicleId === null ||
      fuelType === undefined ||
      fuelType === null ||
      odometer === undefined ||
      odometer === null ||
      quantity === undefined ||
      quantity === null ||
      amount === undefined ||
      amount === null
    ) {
      return res.status(400).json({
        success: false,
        message:
          "vehicleId, fuelType, odometer, quantity, and amount are required",
      });
    }

    if (!isValidObjectId(vehicleId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid vehicle ID",
      });
    }

    const normalizedFuelType =
      typeof fuelType === "string" ? fuelType.trim().toLowerCase() : "";
    if (!ALLOWED_FUEL_TYPES.includes(normalizedFuelType)) {
      return res.status(400).json({
        success: false,
        message: "Fuel type must be one of: petrol, diesel, cng",
      });
    }

    const parsedOdometer = parseFiniteNumber(odometer);
    if (parsedOdometer === null || parsedOdometer < 0) {
      return res.status(400).json({
        success: false,
        message: "Odometer must be a valid non-negative number",
      });
    }

    const parsedQuantity = parseFiniteNumber(quantity);
    if (parsedQuantity === null || parsedQuantity <= 0) {
      return res.status(400).json({
        success: false,
        message: "Quantity must be a valid number greater than 0",
      });
    }

    const parsedAmount = parseFiniteNumber(amount);
    if (parsedAmount === null || parsedAmount <= 0) {
      return res.status(400).json({
        success: false,
        message: "Amount must be a valid number greater than 0",
      });
    }

    let parsedDate = new Date();
    if (hasOwn("date") && date !== undefined && date !== null) {
      parsedDate = parseValidDate(date);
      if (!parsedDate) {
        return res.status(400).json({
          success: false,
          message: "Date must be a valid date",
        });
      }
    }

    let parsedIsFullTank = false;
    if (hasOwn("isFullTank") && isFullTank !== undefined) {
      if (typeof isFullTank !== "boolean") {
        return res.status(400).json({
          success: false,
          message: "isFullTank must be a boolean",
        });
      }
      parsedIsFullTank = isFullTank;
    }

    const parsedCheckpoint = parseFuelLevelCheckpoint(fuelLevelCheckpoint);
    if (!parsedCheckpoint.ok) {
      return res.status(400).json({
        success: false,
        message: parsedCheckpoint.message,
      });
    }

    const parsedReserveDistance = parseReserveDistanceKm(reserveDistanceKm);
    if (!parsedReserveDistance.ok) {
      return res.status(400).json({
        success: false,
        message: parsedReserveDistance.message,
      });
    }

    let trimmedFuelStation;
    if (hasOwn("fuelStation") && fuelStation !== undefined && fuelStation !== null) {
      if (typeof fuelStation !== "string") {
        return res.status(400).json({
          success: false,
          message: "fuelStation must be a string",
        });
      }
      trimmedFuelStation = fuelStation.trim();
    }

    let trimmedNotes;
    if (hasOwn("notes") && notes !== undefined && notes !== null) {
      if (typeof notes !== "string") {
        return res.status(400).json({
          success: false,
          message: "notes must be a string",
        });
      }
      trimmedNotes = notes.trim();
    }

    const userId = getAuthenticatedUserId(req);
    if (!userId) {
      return res.status(401).json({
        success: false,
        message: "Authentication required",
      });
    }

    const vehicle = await Vehicle.findOne({ _id: vehicleId, userId });
    if (!vehicle) {
      return res.status(404).json({
        success: false,
        message: "Vehicle not found",
      });
    }

    if (parsedOdometer < vehicle.odometer) {
      return res.status(400).json({
        success: false,
        message: `Odometer reading (${parsedOdometer}) cannot be lower than the vehicle's current recorded odometer (${vehicle.odometer})`,
      });
    }

    // Atomically advance Vehicle.odometer only if owned by user and current reading <= parsedOdometer
    const previousOdometer = vehicle.odometer;
    const updatedVehicle = await Vehicle.findOneAndUpdate(
      {
        _id: vehicle._id,
        userId,
        odometer: { $lte: parsedOdometer },
      },
      { $max: { odometer: parsedOdometer } },
      { returnDocument: "after" }
    );

    if (!updatedVehicle) {
      const latestVehicle = await Vehicle.findOne({ _id: vehicle._id, userId });
      if (!latestVehicle) {
        return res.status(404).json({
          success: false,
          message: "Vehicle not found",
        });
      }
      return res.status(400).json({
        success: false,
        message: `Odometer reading (${parsedOdometer}) cannot be lower than the vehicle's current recorded odometer (${latestVehicle.odometer})`,
      });
    }

    const derivedUnitPrice = calculateUnitPrice(parsedAmount, parsedQuantity);

    let fuelEntry;
    try {
      fuelEntry = await FuelEntry.create({
        userId,
        vehicleId: vehicle._id,
        fuelType: normalizedFuelType,
        date: parsedDate,
        odometer: parsedOdometer,
        quantity: parsedQuantity,
        amount: parsedAmount,
        unitPrice: derivedUnitPrice,
        isFullTank: parsedIsFullTank,
        ...(hasOwn("fuelLevelCheckpoint") && parsedCheckpoint.value !== null
          ? { fuelLevelCheckpoint: parsedCheckpoint.value }
          : {}),
        ...(hasOwn("reserveDistanceKm") && parsedReserveDistance.value !== null
          ? { reserveDistanceKm: parsedReserveDistance.value }
          : {}),
        ...(trimmedFuelStation !== undefined
          ? { fuelStation: trimmedFuelStation }
          : {}),
        ...(trimmedNotes !== undefined ? { notes: trimmedNotes } : {}),
      });
    } catch (createError) {
      // Roll back Vehicle.odometer only if no newer concurrent request moved past parsedOdometer
      if (parsedOdometer > previousOdometer) {
        await Vehicle.findOneAndUpdate(
          {
            _id: vehicle._id,
            userId,
            odometer: parsedOdometer,
          },
          { $set: { odometer: previousOdometer } }
        ).catch(() => {});
      }
      throw createError;
    }

    return res.status(201).json({
      success: true,
      message: "Fuel entry added successfully",
      data: fuelEntry,
      vehicleOdometer: updatedVehicle.odometer,
    });
  } catch (error) {
    if (error.name === "ValidationError") {
      const messages = Object.values(error.errors).map((err) => err.message);
      return res.status(400).json({
        success: false,
        message: messages.join(", "),
      });
    }

    if (error.name === "CastError") {
      return res.status(400).json({
        success: false,
        message: "Invalid input value",
      });
    }

    console.error("Error adding fuel entry:", error);
    return res.status(500).json({
      success: false,
      message: "Internal server error",
    });
  }
};

const getFuelEntries = async (req, res) => {
  try {
    const userId = getAuthenticatedUserId(req);
    if (!userId) {
      return res.status(401).json({
        success: false,
        message: "Authentication required",
      });
    }

    const filter = { userId };

    if (req.query.vehicleId !== undefined) {
      const { vehicleId } = req.query;

      if (!isValidObjectId(vehicleId)) {
        return res.status(400).json({
          success: false,
          message: "Invalid vehicle ID",
        });
      }

      const vehicle = await Vehicle.findOne({ _id: vehicleId, userId });
      if (!vehicle) {
        return res.status(404).json({
          success: false,
          message: "Vehicle not found",
        });
      }

      filter.vehicleId = vehicle._id;
    } else {
      // Exclude orphaned entries whose parent vehicle has been deleted.
      const userVehicles = await Vehicle.find({ userId }, { _id: 1 }).lean();
      if (userVehicles.length === 0) {
        return res.status(200).json({
          success: true,
          count: 0,
          data: [],
        });
      }
      filter.vehicleId = { $in: userVehicles.map((vehicle) => vehicle._id) };
    }

    const entries = await FuelEntry.find(filter)
      .sort({ date: -1, createdAt: -1 })
      .populate("vehicleId", VEHICLE_POPULATE_FIELDS);

    return res.status(200).json({
      success: true,
      count: entries.length,
      data: entries,
    });
  } catch (error) {
    if (error.name === "CastError") {
      return res.status(400).json({
        success: false,
        message: "Invalid vehicle ID",
      });
    }

    console.error("Error fetching fuel entries:", error);
    return res.status(500).json({
      success: false,
      message: "Internal server error",
    });
  }
};

const getFuelEntryById = async (req, res) => {
  try {
    const { id } = req.params;

    if (!isValidObjectId(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid fuel entry ID",
      });
    }

    const userId = getAuthenticatedUserId(req);
    if (!userId) {
      return res.status(401).json({
        success: false,
        message: "Authentication required",
      });
    }

    const entry = await FuelEntry.findOne({ _id: id, userId }).populate(
      "vehicleId",
      VEHICLE_POPULATE_FIELDS
    );

    if (!entry) {
      return res.status(404).json({
        success: false,
        message: "Fuel entry not found",
      });
    }

    return res.status(200).json({
      success: true,
      data: entry,
    });
  } catch (error) {
    if (error.name === "CastError") {
      return res.status(400).json({
        success: false,
        message: "Invalid fuel entry ID",
      });
    }

    console.error("Error fetching fuel entry:", error);
    return res.status(500).json({
      success: false,
      message: "Internal server error",
    });
  }
};

const updateFuelEntry = async (req, res) => {
  try {
    const { id } = req.params;

    if (!isValidObjectId(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid fuel entry ID",
      });
    }

    const body = getPlainBody(req);
    const hasOwn = (key) => Object.prototype.hasOwnProperty.call(body, key);
    const updates = {};

    if (hasOwn("vehicleId")) {
      if (!isValidObjectId(body.vehicleId)) {
        return res.status(400).json({
          success: false,
          message: "Invalid vehicle ID",
        });
      }
      updates.vehicleId = body.vehicleId;
    }

    if (hasOwn("fuelType")) {
      const normalizedFuelType =
        typeof body.fuelType === "string"
          ? body.fuelType.trim().toLowerCase()
          : "";
      if (!ALLOWED_FUEL_TYPES.includes(normalizedFuelType)) {
        return res.status(400).json({
          success: false,
          message: "Fuel type must be one of: petrol, diesel, cng",
        });
      }
      updates.fuelType = normalizedFuelType;
    }

    if (hasOwn("date")) {
      const parsedDate = parseValidDate(body.date);
      if (!parsedDate) {
        return res.status(400).json({
          success: false,
          message: "Date must be a valid date",
        });
      }
      updates.date = parsedDate;
    }

    if (hasOwn("odometer")) {
      const parsedOdometer = parseFiniteNumber(body.odometer);
      if (parsedOdometer === null || parsedOdometer < 0) {
        return res.status(400).json({
          success: false,
          message: "Odometer must be a valid non-negative number",
        });
      }
      updates.odometer = parsedOdometer;
    }

    if (hasOwn("quantity")) {
      const parsedQuantity = parseFiniteNumber(body.quantity);
      if (parsedQuantity === null || parsedQuantity <= 0) {
        return res.status(400).json({
          success: false,
          message: "Quantity must be a valid number greater than 0",
        });
      }
      updates.quantity = parsedQuantity;
    }

    if (hasOwn("amount")) {
      const parsedAmount = parseFiniteNumber(body.amount);
      if (parsedAmount === null || parsedAmount <= 0) {
        return res.status(400).json({
          success: false,
          message: "Amount must be a valid number greater than 0",
        });
      }
      updates.amount = parsedAmount;
    }

    if (hasOwn("isFullTank")) {
      if (typeof body.isFullTank !== "boolean") {
        return res.status(400).json({
          success: false,
          message: "isFullTank must be a boolean",
        });
      }
      updates.isFullTank = body.isFullTank;
    }

    if (hasOwn("fuelLevelCheckpoint")) {
      const parsedCheckpoint = parseFuelLevelCheckpoint(
        body.fuelLevelCheckpoint
      );
      if (!parsedCheckpoint.ok) {
        return res.status(400).json({
          success: false,
          message: parsedCheckpoint.message,
        });
      }
      updates.fuelLevelCheckpoint = parsedCheckpoint.value;
    }

    if (hasOwn("reserveDistanceKm")) {
      const parsedReserveDistance = parseReserveDistanceKm(
        body.reserveDistanceKm
      );
      if (!parsedReserveDistance.ok) {
        return res.status(400).json({
          success: false,
          message: parsedReserveDistance.message,
        });
      }
      updates.reserveDistanceKm = parsedReserveDistance.value;
    }

    if (hasOwn("fuelStation")) {
      if (body.fuelStation === null) {
        updates.fuelStation = undefined;
      } else if (typeof body.fuelStation !== "string") {
        return res.status(400).json({
          success: false,
          message: "fuelStation must be a string or null",
        });
      } else {
        updates.fuelStation = body.fuelStation.trim();
      }
    }

    if (hasOwn("notes")) {
      if (body.notes === null) {
        updates.notes = undefined;
      } else if (typeof body.notes !== "string") {
        return res.status(400).json({
          success: false,
          message: "notes must be a string or null",
        });
      } else {
        updates.notes = body.notes.trim();
      }
    }

    if (Object.keys(updates).length === 0) {
      return res.status(400).json({
        success: false,
        message:
          "At least one valid field (vehicleId, fuelType, date, odometer, quantity, amount, isFullTank, fuelLevelCheckpoint, reserveDistanceKm, fuelStation, notes) must be provided",
      });
    }

    const userId = getAuthenticatedUserId(req);
    if (!userId) {
      return res.status(401).json({
        success: false,
        message: "Authentication required",
      });
    }

    const entry = await FuelEntry.findOne({ _id: id, userId });
    if (!entry) {
      return res.status(404).json({
        success: false,
        message: "Fuel entry not found",
      });
    }

    const previousVehicleId = entry.vehicleId.toString();
    const previousEntryOdometer = entry.odometer;

    if (updates.vehicleId) {
      const targetVehicle = await Vehicle.findOne({
        _id: updates.vehicleId,
        userId,
      });
      if (!targetVehicle) {
        return res.status(404).json({
          success: false,
          message: "Target vehicle not found",
        });
      }
      entry.vehicleId = targetVehicle._id;
    }

    for (const [key, value] of Object.entries(updates)) {
      if (key === "vehicleId") continue;
      entry[key] = value;
    }

    // Server derives unitPrice from effective amount / quantity (also enforced by pre-validate hook)
    entry.unitPrice = calculateUnitPrice(entry.amount, entry.quantity);

    await entry.save();

    // Keep Vehicle.odometer consistent after edit or vehicle reassignment
    const nextVehicleId = entry.vehicleId.toString();
    const nextEntryOdometer = entry.odometer;

    if (nextVehicleId !== previousVehicleId) {
      await Vehicle.findOneAndUpdate(
        { _id: nextVehicleId, userId },
        { $max: { odometer: nextEntryOdometer } }
      );
      await recalculateVehicleOdometerIfNeeded({
        vehicleId: previousVehicleId,
        userId,
        expectedOdometer: previousEntryOdometer,
      });
    } else if (nextEntryOdometer > previousEntryOdometer) {
      await Vehicle.findOneAndUpdate(
        { _id: nextVehicleId, userId },
        { $max: { odometer: nextEntryOdometer } }
      );
    } else if (nextEntryOdometer < previousEntryOdometer) {
      await recalculateVehicleOdometerIfNeeded({
        vehicleId: nextVehicleId,
        userId,
        expectedOdometer: previousEntryOdometer,
      });
    }

    return res.status(200).json({
      success: true,
      message: "Fuel entry updated successfully",
      data: entry,
    });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({
        success: false,
        message: "Duplicate fuel entry conflict",
      });
    }

    if (error.name === "ValidationError") {
      const messages = Object.values(error.errors).map((err) => err.message);
      return res.status(400).json({
        success: false,
        message: messages.join(", "),
      });
    }

    if (error.name === "CastError") {
      return res.status(400).json({
        success: false,
        message: "Invalid input value",
      });
    }

    console.error("Error updating fuel entry:", error);
    return res.status(500).json({
      success: false,
      message: "Internal server error",
    });
  }
};

const deleteFuelEntry = async (req, res) => {
  try {
    const { id } = req.params;

    if (!isValidObjectId(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid fuel entry ID",
      });
    }

    const userId = getAuthenticatedUserId(req);
    if (!userId) {
      return res.status(401).json({
        success: false,
        message: "Authentication required",
      });
    }

    const deletedEntry = await FuelEntry.findOneAndDelete({ _id: id, userId });

    if (!deletedEntry) {
      return res.status(404).json({
        success: false,
        message: "Fuel entry not found",
      });
    }

    // If the deleted entry held the vehicle's latest odometer, recalculate from remaining fuel entries
    await recalculateVehicleOdometerIfNeeded({
      vehicleId: deletedEntry.vehicleId,
      userId,
      expectedOdometer: deletedEntry.odometer,
    });

    return res.status(200).json({
      success: true,
      message: "Fuel entry deleted successfully",
    });
  } catch (error) {
    if (error.name === "CastError") {
      return res.status(400).json({
        success: false,
        message: "Invalid fuel entry ID",
      });
    }

    console.error("Error deleting fuel entry:", error);
    return res.status(500).json({
      success: false,
      message: "Internal server error",
    });
  }
};

const getVehicleMileage = async (req, res) => {
  try {
    const { vehicleId } = req.params;

    if (!isValidObjectId(vehicleId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid vehicle ID",
      });
    }

    const userId = getAuthenticatedUserId(req);
    if (!userId) {
      return res.status(401).json({
        success: false,
        message: "Authentication required",
      });
    }

    const vehicle = await Vehicle.findOne({ _id: vehicleId, userId });
    if (!vehicle) {
      return res.status(404).json({
        success: false,
        message: "Vehicle not found",
      });
    }

    const [entries, reserveEvents] = await Promise.all([
      FuelEntry.find({
        userId,
        vehicleId: vehicle._id,
      })
        .sort({ date: 1, odometer: 1, createdAt: 1 })
        .lean(),
      ReserveEvent.find({
        userId,
        vehicleId: vehicle._id,
      })
        .sort({ date: 1, odometer: 1, createdAt: 1 })
        .lean(),
    ]);

    const requestedMethod = req.query.method;
    let mileage;

    const fullTankMileage = calculateMileage(entries);
    const checkpointMileage = calculateCheckpointMileage(entries, reserveEvents);
    const reserveDistanceInsights = calculateReserveDistanceInsights(entries);

    const buildAvailableMethods = (unit) => [
      {
        method: "full_tank",
        label: fullTankMileage.methodLabel,
        isEstimated: false,
        recommended: true,
        status: fullTankMileage.status,
        hasMileageData: fullTankMileage.hasMileageData,
        averageMileage: fullTankMileage.averageMileage,
        unit: fullTankMileage.unit ?? unit,
        completedIntervals: fullTankMileage.completedIntervals,
      },
      ...["reserve", "approx_1l", "approx_2l"].map((level) => {
        const levelData = checkpointMileage.byCheckpoint?.[level];
        return {
          method: level,
          label:
            levelData?.methodLabel ||
            (level === "reserve"
              ? "Reserve → Reserve"
              : level === "approx_1l"
                ? "1L → 1L"
                : "2L → 2L"),
          isEstimated: true,
          recommended: false,
          status:
            checkpointMileage.status === "mixed_fuel_types"
              ? "mixed_fuel_types"
              : levelData?.status || "collecting_data",
          hasMileageData: Boolean(levelData?.hasMileageData),
          averageMileage: levelData?.averageMileage ?? null,
          unit: checkpointMileage.unit ?? unit,
          completedIntervals: levelData?.completedIntervals ?? 0,
        };
      }),
    ];

    if (requestedMethod === "full_tank") {
      mileage = {
        ...fullTankMileage,
        reserveDistanceInsights,
      };
    } else if (requestedMethod === "reserve_to_reserve") {
      mileage = {
        ...calculateReserveToReserveMileage(entries, reserveEvents),
        fullTankMileage,
        reserveDistanceInsights,
      };
    } else if (requestedMethod === "checkpoint") {
      mileage = {
        ...checkpointMileage,
        fullTankMileage,
        availableMethods: buildAvailableMethods(checkpointMileage.unit),
        reserveDistanceInsights,
      };
    } else if (fullTankMileage.hasMileageData) {
      // Full-tank-to-full-tank is the recommended, most accurate method and takes priority when available
      mileage = {
        ...fullTankMileage,
        activeCheckpoint: null,
        byCheckpoint: checkpointMileage.byCheckpoint,
        checkpointMileage,
        fullTankMileage,
        availableMethods: buildAvailableMethods(fullTankMileage.unit),
        reserveDistanceInsights,
      };
    } else {
      mileage = {
        ...checkpointMileage,
        fullTankMileage,
        availableMethods: buildAvailableMethods(checkpointMileage.unit),
        reserveDistanceInsights,
      };
    }

    return res.status(200).json({
      success: true,
      vehicle: {
        _id: vehicle._id,
        type: vehicle.type,
        brand: vehicle.brand,
        model: vehicle.model,
        nickname: vehicle.nickname,
        engineCc: vehicle.engineCc,
        fuelType: vehicle.fuelType ?? null,
        registrationNumber: vehicle.registrationNumber,
      },
      data: mileage,
    });
  } catch (error) {
    if (error.name === "CastError") {
      return res.status(400).json({
        success: false,
        message: "Invalid vehicle ID",
      });
    }

    console.error("Error calculating vehicle mileage:", error);
    return res.status(500).json({
      success: false,
      message: "Internal server error",
    });
  }
};

module.exports = {
  addFuelEntry,
  getFuelEntries,
  getFuelEntryById,
  updateFuelEntry,
  deleteFuelEntry,
  getVehicleMileage,
};

const mongoose = require("mongoose");
const Vehicle = require("../models/Vehicle");
const FuelEntry = require("../models/FuelEntry");
const Expense = require("../models/Expense");
const ReserveEvent = require("../models/ReserveEvent");

const ALLOWED_VEHICLE_TYPES = ["car", "bike", "scooty"];
const ALLOWED_VEHICLE_FUEL_TYPES = ["petrol", "diesel", "cng", "electric"];

const parseVehicleFuelType = (value) => {
  if (value === undefined || value === null || value === "") {
    return { ok: true, value: null };
  }

  if (typeof value !== "string") {
    return {
      ok: false,
      message: "Fuel type must be one of: petrol, diesel, cng, electric",
    };
  }

  const normalized = value.trim().toLowerCase();
  if (!ALLOWED_VEHICLE_FUEL_TYPES.includes(normalized)) {
    return {
      ok: false,
      message: "Fuel type must be one of: petrol, diesel, cng, electric",
    };
  }

  return { ok: true, value: normalized };
};

const isValidObjectId = (id) =>
  typeof id === "string" &&
  /^[0-9a-fA-F]{24}$/.test(id) &&
  mongoose.Types.ObjectId.isValid(id);

const getAuthenticatedUserId = (req) =>
  req.user && typeof req.user.sub === "string" ? req.user.sub.trim() : "";

const parseEngineCc = (value) => {
  if (value === undefined || value === null || value === "") {
    return { ok: true, value: null };
  }

  if (
    typeof value === "boolean" ||
    typeof value === "object" ||
    (typeof value === "string" && value.trim() === "")
  ) {
    return {
      ok: false,
      message: "Engine capacity (CC) must be a valid non-negative number",
    };
  }

  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) {
    return {
      ok: false,
      message: "Engine capacity (CC) must be a valid non-negative number",
    };
  }

  return { ok: true, value: parsed };
};

const addVehicle = async (req, res) => {
  try {
    const {
      type,
      brand,
      model,
      nickname,
      engineCc,
      fuelType,
      registrationNumber,
      purchaseDate,
      odometer,
    } = req.body || {};

    // Normalize text inputs
    const normalizedType =
      typeof type === "string" ? type.trim().toLowerCase() : "";
    const trimmedBrand = typeof brand === "string" ? brand.trim() : "";
    const trimmedModel = typeof model === "string" ? model.trim() : "";
    const normalizedRegistrationNumber =
      typeof registrationNumber === "string"
        ? registrationNumber.trim().toUpperCase()
        : "";

    let trimmedNickname = "";
    if (nickname !== undefined && nickname !== null) {
      if (typeof nickname !== "string") {
        return res.status(400).json({
          success: false,
          message: "Nickname must be a string",
        });
      }
      trimmedNickname = nickname.trim();
    }

    const parsedEngineCcResult = parseEngineCc(engineCc);
    if (!parsedEngineCcResult.ok) {
      return res.status(400).json({
        success: false,
        message: parsedEngineCcResult.message,
      });
    }

    const parsedFuelTypeResult = parseVehicleFuelType(fuelType);
    if (!parsedFuelTypeResult.ok) {
      return res.status(400).json({
        success: false,
        message: parsedFuelTypeResult.message,
      });
    }

    // Validate required fields
    if (
      !normalizedType ||
      !trimmedBrand ||
      !trimmedModel ||
      !normalizedRegistrationNumber
    ) {
      return res.status(400).json({
        success: false,
        message: "type, brand, model, and registrationNumber are required",
      });
    }

    // Validate vehicle type
    if (!ALLOWED_VEHICLE_TYPES.includes(normalizedType)) {
      return res.status(400).json({
        success: false,
        message: "Vehicle type must be one of: car, bike, scooty",
      });
    }

    // Validate odometer
    let parsedOdometer = 0;
    if (odometer !== undefined && odometer !== null) {
      if (
        typeof odometer === "boolean" ||
        odometer === "" ||
        typeof odometer === "object"
      ) {
        return res.status(400).json({
          success: false,
          message: "Odometer must be a valid non-negative number",
        });
      }

      parsedOdometer = Number(odometer);
      if (!Number.isFinite(parsedOdometer) || parsedOdometer < 0) {
        return res.status(400).json({
          success: false,
          message: "Odometer must be a valid non-negative number",
        });
      }
    }

    const userId = getAuthenticatedUserId(req);
    if (!userId) {
      return res.status(401).json({
        success: false,
        message: "Authentication required",
      });
    }

    const vehicle = await Vehicle.create({
      userId,
      type: normalizedType,
      brand: trimmedBrand,
      model: trimmedModel,
      nickname: trimmedNickname,
      engineCc: parsedEngineCcResult.value,
      fuelType: parsedFuelTypeResult.value,
      registrationNumber: normalizedRegistrationNumber,
      purchaseDate:
        purchaseDate === undefined || purchaseDate === null || purchaseDate === ""
          ? null
          : purchaseDate,
      odometer: parsedOdometer,
    });

    return res.status(201).json({
      success: true,
      message: "Vehicle added successfully",
      data: vehicle,
    });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({
        success: false,
        message:
          "A vehicle with this registration number already exists for this user",
      });
    }

    if (error.name === "ValidationError") {
      const messages = Object.values(error.errors).map((err) => err.message);
      return res.status(400).json({
        success: false,
        message: messages.join(", "),
      });
    }

    console.error("Error adding vehicle:", error);
    return res.status(500).json({
      success: false,
      message: "Internal server error",
    });
  }
};

const getVehicles = async (req, res) => {
  try {
    const userId = getAuthenticatedUserId(req);
    if (!userId) {
      return res.status(401).json({
        success: false,
        message: "Authentication required",
      });
    }

    const vehicles = await Vehicle.find({ userId }).sort({ createdAt: -1 });

    return res.status(200).json({
      success: true,
      count: vehicles.length,
      data: vehicles,
    });
  } catch (error) {
    console.error("Error fetching vehicles:", error);
    return res.status(500).json({
      success: false,
      message: "Internal server error",
    });
  }
};

const getVehicleById = async (req, res) => {
  try {
    const { id } = req.params;

    if (!isValidObjectId(id)) {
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

    const vehicle = await Vehicle.findOne({ _id: id, userId });

    if (!vehicle) {
      return res.status(404).json({
        success: false,
        message: "Vehicle not found",
      });
    }

    return res.status(200).json({
      success: true,
      data: vehicle,
    });
  } catch (error) {
    if (error.name === "CastError") {
      return res.status(400).json({
        success: false,
        message: "Invalid vehicle ID",
      });
    }

    console.error("Error fetching vehicle:", error);
    return res.status(500).json({
      success: false,
      message: "Internal server error",
    });
  }
};

const updateVehicle = async (req, res) => {
  try {
    const { id } = req.params;

    if (!isValidObjectId(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid vehicle ID",
      });
    }

    const body =
      req.body && typeof req.body === "object" && !Array.isArray(req.body)
        ? req.body
        : {};

    const hasOwn = (key) => Object.prototype.hasOwnProperty.call(body, key);
    const updates = {};

    if (hasOwn("type")) {
      const normalizedType =
        typeof body.type === "string" ? body.type.trim().toLowerCase() : "";
      if (!ALLOWED_VEHICLE_TYPES.includes(normalizedType)) {
        return res.status(400).json({
          success: false,
          message: "Vehicle type must be one of: car, bike, scooty",
        });
      }
      updates.type = normalizedType;
    }

    if (hasOwn("brand")) {
      const trimmedBrand =
        typeof body.brand === "string" ? body.brand.trim() : "";
      if (!trimmedBrand) {
        return res.status(400).json({
          success: false,
          message: "Brand must be a non-empty string",
        });
      }
      updates.brand = trimmedBrand;
    }

    if (hasOwn("model")) {
      const trimmedModel =
        typeof body.model === "string" ? body.model.trim() : "";
      if (!trimmedModel) {
        return res.status(400).json({
          success: false,
          message: "Model must be a non-empty string",
        });
      }
      updates.model = trimmedModel;
    }

    if (hasOwn("nickname")) {
      if (body.nickname === null) {
        updates.nickname = "";
      } else if (typeof body.nickname !== "string") {
        return res.status(400).json({
          success: false,
          message: "Nickname must be a string or null",
        });
      } else {
        updates.nickname = body.nickname.trim();
      }
    }

    if (hasOwn("engineCc")) {
      const parsedEngineCcResult = parseEngineCc(body.engineCc);
      if (!parsedEngineCcResult.ok) {
        return res.status(400).json({
          success: false,
          message: parsedEngineCcResult.message,
        });
      }
      updates.engineCc = parsedEngineCcResult.value;
    }

    if (hasOwn("fuelType")) {
      const parsedFuelTypeResult = parseVehicleFuelType(body.fuelType);
      if (!parsedFuelTypeResult.ok) {
        return res.status(400).json({
          success: false,
          message: parsedFuelTypeResult.message,
        });
      }
      updates.fuelType = parsedFuelTypeResult.value;
    }

    if (hasOwn("registrationNumber")) {
      const normalizedRegistrationNumber =
        typeof body.registrationNumber === "string"
          ? body.registrationNumber.trim().toUpperCase()
          : "";
      if (!normalizedRegistrationNumber) {
        return res.status(400).json({
          success: false,
          message: "Registration number must be a non-empty string",
        });
      }
      updates.registrationNumber = normalizedRegistrationNumber;
    }

    if (hasOwn("purchaseDate")) {
      if (body.purchaseDate === null) {
        updates.purchaseDate = null;
      } else if (
        typeof body.purchaseDate === "boolean" ||
        (typeof body.purchaseDate === "string" &&
          body.purchaseDate.trim() === "") ||
        (typeof body.purchaseDate !== "string" &&
          typeof body.purchaseDate !== "number")
      ) {
        return res.status(400).json({
          success: false,
          message: "Purchase date must be a valid date or null",
        });
      } else {
        const parsedDate = new Date(body.purchaseDate);
        if (Number.isNaN(parsedDate.getTime())) {
          return res.status(400).json({
            success: false,
            message: "Purchase date must be a valid date or null",
          });
        }
        updates.purchaseDate = parsedDate;
      }
    }

    if (hasOwn("odometer")) {
      if (
        body.odometer === null ||
        typeof body.odometer === "boolean" ||
        typeof body.odometer === "object" ||
        (typeof body.odometer === "string" && body.odometer.trim() === "")
      ) {
        return res.status(400).json({
          success: false,
          message: "Odometer must be a valid non-negative number",
        });
      }

      const parsedOdometer = Number(body.odometer);
      if (!Number.isFinite(parsedOdometer) || parsedOdometer < 0) {
        return res.status(400).json({
          success: false,
          message: "Odometer must be a valid non-negative number",
        });
      }
      updates.odometer = parsedOdometer;
    }

    if (Object.keys(updates).length === 0) {
      return res.status(400).json({
        success: false,
        message:
          "At least one valid field (type, brand, model, nickname, engineCc, fuelType, registrationNumber, purchaseDate, odometer) must be provided",
      });
    }

    const userId = getAuthenticatedUserId(req);
    if (!userId) {
      return res.status(401).json({
        success: false,
        message: "Authentication required",
      });
    }

    const updatedVehicle = await Vehicle.findOneAndUpdate(
      { _id: id, userId },
      { $set: updates },
      {
        returnDocument: "after",
        runValidators: true,
        timestamps: true,
      }
    );

    if (!updatedVehicle) {
      return res.status(404).json({
        success: false,
        message: "Vehicle not found",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Vehicle updated successfully",
      data: updatedVehicle,
    });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({
        success: false,
        message:
          "A vehicle with this registration number already exists for this user",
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

    console.error("Error updating vehicle:", error);
    return res.status(500).json({
      success: false,
      message: "Internal server error",
    });
  }
};

const performCascadeDelete = async ({ vehicleId, userId, session }) => {
  const options = session ? { session } : {};

  const deletedVehicle = await Vehicle.findOneAndDelete(
    { _id: vehicleId, userId },
    options
  );

  if (!deletedVehicle) {
    return null;
  }

  const scopeFilter = { userId, vehicleId: deletedVehicle._id };
  const [fuelResult, expenseResult, reserveResult] = await Promise.all([
    FuelEntry.deleteMany(scopeFilter, options),
    Expense.deleteMany(scopeFilter, options),
    ReserveEvent.deleteMany(scopeFilter, options),
  ]);

  return {
    deletedVehicle,
    deletedCounts: {
      fuelEntries: fuelResult.deletedCount ?? 0,
      expenses: expenseResult.deletedCount ?? 0,
      reserveEvents: reserveResult.deletedCount ?? 0,
    },
  };
};

const isTransactionUnsupportedError = (error) => {
  const msg = String(error?.message || "");
  return (
    error?.code === 20 ||
    msg.includes("Transaction numbers are only allowed on a replica set") ||
    msg.includes("transactions are not supported")
  );
};

const deleteVehicle = async (req, res) => {
  let session = null;

  try {
    const { id } = req.params;

    if (!isValidObjectId(id)) {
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

    let result = null;
    session = await mongoose.startSession();

    try {
      await session.withTransaction(async () => {
        result = await performCascadeDelete({ vehicleId: id, userId, session });
        if (!result) {
          await session.abortTransaction();
        }
      });
    } catch (txError) {
      if (isTransactionUnsupportedError(txError)) {
        result = await performCascadeDelete({
          vehicleId: id,
          userId,
          session: null,
        });
      } else {
        throw txError;
      }
    }

    if (!result) {
      return res.status(404).json({
        success: false,
        message: "Vehicle not found",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Vehicle and associated records deleted successfully",
      deletedCounts: result.deletedCounts,
    });
  } catch (error) {
    if (error.name === "CastError") {
      return res.status(400).json({
        success: false,
        message: "Invalid vehicle ID",
      });
    }

    console.error("Error deleting vehicle:", error);
    return res.status(500).json({
      success: false,
      message: "Internal server error",
    });
  } finally {
    if (session) {
      await session.endSession().catch(() => {});
    }
  }
};

module.exports = {
  addVehicle,
  getVehicles,
  getVehicleById,
  updateVehicle,
  deleteVehicle,
};

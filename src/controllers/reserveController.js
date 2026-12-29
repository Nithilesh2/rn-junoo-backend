const mongoose = require("mongoose");
const ReserveEvent = require("../models/ReserveEvent");
const Vehicle = require("../models/Vehicle");

const ALLOWED_FIELDS = ["vehicleId", "odometer", "date"];
const VEHICLE_POPULATE_FIELDS = "type brand model nickname registrationNumber";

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

const addReserveEvent = async (req, res) => {
  try {
    const body =
      req.body && typeof req.body === "object" && !Array.isArray(req.body)
        ? req.body
        : null;

    if (!body) {
      return res.status(400).json({
        success: false,
        message: "Request body must be a valid JSON object",
      });
    }

    const unsupported = Object.keys(body).filter(
      (key) => !ALLOWED_FIELDS.includes(key)
    );
    if (unsupported.length > 0) {
      return res.status(400).json({
        success: false,
        message: `Unsupported field(s) provided: ${unsupported.join(", ")}`,
      });
    }

    const { vehicleId, odometer, date } = body;

    if (
      vehicleId === undefined ||
      vehicleId === null ||
      odometer === undefined ||
      odometer === null
    ) {
      return res.status(400).json({
        success: false,
        message: "vehicleId and odometer are required",
      });
    }

    if (!isValidObjectId(vehicleId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid vehicle ID",
      });
    }

    const parsedOdometer = parseFiniteNumber(odometer);
    if (parsedOdometer === null || parsedOdometer < 0) {
      return res.status(400).json({
        success: false,
        message: "Odometer must be a valid non-negative number",
      });
    }

    let parsedDate = new Date();
    if (
      Object.prototype.hasOwnProperty.call(body, "date") &&
      date !== undefined &&
      date !== null
    ) {
      parsedDate = parseValidDate(date);
      if (!parsedDate) {
        return res.status(400).json({
          success: false,
          message: "Date must be a valid date",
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

    const vehicle = await Vehicle.findOne({ _id: vehicleId, userId });
    if (!vehicle) {
      return res.status(404).json({
        success: false,
        message: "Vehicle not found",
      });
    }

    // Prevent duplicate reserve event at the same odometer reading
    const duplicateOdo = await ReserveEvent.findOne({
      userId,
      vehicleId: vehicle._id,
      odometer: parsedOdometer,
    }).lean();

    if (duplicateOdo) {
      return res.status(409).json({
        success: false,
        message: `A reserve event at ${parsedOdometer} km already exists for this vehicle`,
      });
    }

    // Check chronological odometer consistency against surrounding reserve events
    const [previousReserve, nextReserve] = await Promise.all([
      ReserveEvent.findOne({
        userId,
        vehicleId: vehicle._id,
        date: { $lte: parsedDate },
      })
        .sort({ date: -1, odometer: -1 })
        .lean(),
      ReserveEvent.findOne({
        userId,
        vehicleId: vehicle._id,
        date: { $gt: parsedDate },
      })
        .sort({ date: 1, odometer: 1 })
        .lean(),
    ]);

    if (previousReserve && parsedOdometer <= previousReserve.odometer) {
      return res.status(400).json({
        success: false,
        message: `Reserve odometer (${parsedOdometer} km) must be greater than the previous reserve event (${previousReserve.odometer} km)`,
      });
    }

    if (nextReserve && parsedOdometer >= nextReserve.odometer) {
      return res.status(400).json({
        success: false,
        message: `Reserve odometer (${parsedOdometer} km) must be lower than the next reserve event (${nextReserve.odometer} km)`,
      });
    }

    const reserveEvent = await ReserveEvent.create({
      userId,
      vehicleId: vehicle._id,
      odometer: parsedOdometer,
      date: parsedDate,
    });

    // Atomically advance Vehicle.odometer if this reserve reading is the latest known
    if (parsedOdometer > vehicle.odometer) {
      await Vehicle.findOneAndUpdate(
        { _id: vehicle._id, userId },
        { $max: { odometer: parsedOdometer } }
      );
    }

    return res.status(201).json({
      success: true,
      message: "Reserve event recorded successfully",
      data: reserveEvent,
    });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({
        success: false,
        message:
          "A reserve event at this odometer reading already exists for this vehicle",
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

    console.error("Error adding reserve event:", error);
    return res.status(500).json({
      success: false,
      message: "Internal server error",
    });
  }
};

const getReserveEvents = async (req, res) => {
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
      // Exclude orphaned reserve events whose parent vehicle has been deleted.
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

    const events = await ReserveEvent.find(filter)
      .select("-__v")
      .sort({ date: -1, odometer: -1 })
      .populate("vehicleId", VEHICLE_POPULATE_FIELDS);

    return res.status(200).json({
      success: true,
      count: events.length,
      data: events,
    });
  } catch (error) {
    if (error.name === "CastError") {
      return res.status(400).json({
        success: false,
        message: "Invalid vehicle ID",
      });
    }

    console.error("Error fetching reserve events:", error);
    return res.status(500).json({
      success: false,
      message: "Internal server error",
    });
  }
};

const deleteReserveEvent = async (req, res) => {
  try {
    const { id } = req.params;

    if (!isValidObjectId(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid reserve event ID",
      });
    }

    const userId = getAuthenticatedUserId(req);
    if (!userId) {
      return res.status(401).json({
        success: false,
        message: "Authentication required",
      });
    }

    const deleted = await ReserveEvent.findOneAndDelete({ _id: id, userId });
    if (!deleted) {
      return res.status(404).json({
        success: false,
        message: "Reserve event not found",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Reserve event deleted successfully",
    });
  } catch (error) {
    if (error.name === "CastError") {
      return res.status(400).json({
        success: false,
        message: "Invalid reserve event ID",
      });
    }

    console.error("Error deleting reserve event:", error);
    return res.status(500).json({
      success: false,
      message: "Internal server error",
    });
  }
};

module.exports = {
  addReserveEvent,
  getReserveEvents,
  deleteReserveEvent,
};

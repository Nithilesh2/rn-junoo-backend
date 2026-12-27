const mongoose = require("mongoose");

const reserveEventSchema = new mongoose.Schema(
  {
    userId: {
      type: String,
      required: [true, "User ID is required"],
      trim: true,
    },
    vehicleId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Vehicle",
      required: [true, "Vehicle ID is required"],
    },
    odometer: {
      type: Number,
      required: [true, "Odometer reading is required"],
      min: [0, "Odometer reading cannot be negative"],
      validate: {
        validator: Number.isFinite,
        message: "Odometer reading must be a valid finite number",
      },
    },
    date: {
      type: Date,
      required: [true, "Reserve event date is required"],
      default: Date.now,
    },
  },
  {
    timestamps: true,
  }
);

// Serves reserve event history per user & vehicle sorted newest-first, and user queries via prefix
reserveEventSchema.index({ userId: 1, vehicleId: 1, date: -1 });

// Prevents duplicate reserve events at the exact same odometer reading for a vehicle
reserveEventSchema.index(
  { userId: 1, vehicleId: 1, odometer: 1 },
  { unique: true }
);

const ReserveEvent = mongoose.model("ReserveEvent", reserveEventSchema);

module.exports = ReserveEvent;

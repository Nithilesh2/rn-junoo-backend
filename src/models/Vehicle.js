const mongoose = require("mongoose");

const vehicleSchema = new mongoose.Schema(
  {
    userId: {
      type: String,
      required: [true, "User ID is required"],
      trim: true,
      index: true,
    },
    type: {
      type: String,
      required: [true, "Vehicle type is required"],
      trim: true,
      lowercase: true,
      enum: {
        values: ["car", "bike", "scooty"],
        message: "Vehicle type must be car, bike, or scooty",
      },
    },
    brand: {
      type: String,
      required: [true, "Brand is required"],
      trim: true,
    },
    model: {
      type: String,
      required: [true, "Model is required"],
      trim: true,
    },
    nickname: {
      type: String,
      trim: true,
      default: "",
    },
    engineCc: {
      type: Number,
      default: null,
      min: [0, "Engine capacity cannot be negative"],
      validate: {
        validator: (value) => value === null || Number.isFinite(value),
        message: "Engine capacity must be a valid non-negative number",
      },
    },
    fuelType: {
      type: String,
      trim: true,
      lowercase: true,
      default: null,
      validate: {
        validator: (value) =>
          value === null ||
          ["petrol", "diesel", "cng", "electric"].includes(value),
        message: "Fuel type must be petrol, diesel, cng, or electric",
      },
    },
    registrationNumber: {
      type: String,
      required: [true, "Registration number is required"],
      trim: true,
      uppercase: true,
    },
    purchaseDate: {
      type: Date,
      default: null,
    },
    odometer: {
      type: Number,
      default: 0,
      min: [0, "Odometer reading cannot be negative"],
    },
  },
  {
    timestamps: true,
  }
);

vehicleSchema.index(
  { userId: 1, registrationNumber: 1 },
  { unique: true }
);

const Vehicle = mongoose.model("Vehicle", vehicleSchema);

module.exports = Vehicle;

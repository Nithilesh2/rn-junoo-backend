const mongoose = require("mongoose");

const calculateUnitPrice = (amount, quantity) =>
  Number((amount / quantity).toFixed(2));

const fuelEntrySchema = new mongoose.Schema(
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
    fuelType: {
      type: String,
      required: [true, "Fuel type is required"],
      trim: true,
      lowercase: true,
      enum: {
        values: ["petrol", "diesel", "cng"],
        message: "Fuel type must be petrol, diesel, or cng",
      },
    },
    date: {
      type: Date,
      required: [true, "Fuel entry date is required"],
      default: Date.now,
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
    quantity: {
      type: Number,
      required: [true, "Fuel quantity is required"],
      validate: {
        validator: (value) => Number.isFinite(value) && value > 0,
        message: "Fuel quantity must be greater than 0",
      },
    },
    amount: {
      type: Number,
      required: [true, "Fuel amount is required"],
      validate: {
        validator: (value) => Number.isFinite(value) && value > 0,
        message: "Fuel amount must be greater than 0",
      },
    },
    unitPrice: {
      type: Number,
      required: [true, "Unit price is required"],
      min: [0, "Unit price cannot be negative"],
      validate: {
        validator: Number.isFinite,
        message: "Unit price must be a valid finite number",
      },
    },
    isFullTank: {
      type: Boolean,
      default: false,
    },
    fuelLevelCheckpoint: {
      type: String,
      trim: true,
      lowercase: true,
      default: null,
      validate: {
        validator: (value) =>
          value === null || ["reserve", "approx_1l", "approx_2l"].includes(value),
        message:
          "Fuel level checkpoint must be one of: reserve, approx_1l, approx_2l",
      },
    },
    reserveDistanceKm: {
      type: Number,
      default: null,
      min: [0, "Reserve distance cannot be negative"],
      validate: {
        validator: (value) => value === null || Number.isFinite(value),
        message: "Reserve distance must be a valid non-negative number",
      },
    },
    fuelStation: {
      type: String,
      trim: true,
    },
    notes: {
      type: String,
      trim: true,
    },
  },
  {
    timestamps: true,
  }
);

// Serves user + vehicle history sorted newest-first, and user-scoped queries via the leftmost prefix
fuelEntrySchema.index({ userId: 1, vehicleId: 1, date: -1 });

// Derive unitPrice on document creation/save and overwrite any client-supplied value
fuelEntrySchema.pre("validate", function () {
  if (
    Number.isFinite(this.amount) &&
    this.amount > 0 &&
    Number.isFinite(this.quantity) &&
    this.quantity > 0
  ) {
    this.unitPrice = calculateUnitPrice(this.amount, this.quantity);
  }
});

// Strip client-supplied unitPrice and recalculate when amount or quantity changes via query update
fuelEntrySchema.pre("findOneAndUpdate", async function () {
  const update = this.getUpdate();
  if (!update || Array.isArray(update)) {
    return;
  }

  if (Object.prototype.hasOwnProperty.call(update, "unitPrice")) {
    delete update.unitPrice;
  }
  if (
    update.$set &&
    Object.prototype.hasOwnProperty.call(update.$set, "unitPrice")
  ) {
    delete update.$set.unitPrice;
  }

  const hasSetAmount =
    update.$set && Object.prototype.hasOwnProperty.call(update.$set, "amount");
  const hasRootAmount = Object.prototype.hasOwnProperty.call(update, "amount");
  const hasSetQuantity =
    update.$set &&
    Object.prototype.hasOwnProperty.call(update.$set, "quantity");
  const hasRootQuantity = Object.prototype.hasOwnProperty.call(
    update,
    "quantity"
  );

  if (
    !hasSetAmount &&
    !hasRootAmount &&
    !hasSetQuantity &&
    !hasRootQuantity
  ) {
    this.setUpdate(update);
    return;
  }

  let effectiveAmount = hasSetAmount
    ? update.$set.amount
    : hasRootAmount
      ? update.amount
      : undefined;
  let effectiveQuantity = hasSetQuantity
    ? update.$set.quantity
    : hasRootQuantity
      ? update.quantity
      : undefined;

  if (effectiveAmount === undefined || effectiveQuantity === undefined) {
    const existing = await this.model
      .findOne(this.getFilter())
      .select("amount quantity")
      .lean();

    if (!existing) {
      this.setUpdate(update);
      return;
    }

    if (effectiveAmount === undefined) {
      effectiveAmount = existing.amount;
    }
    if (effectiveQuantity === undefined) {
      effectiveQuantity = existing.quantity;
    }
  }

  const parsedAmount = Number(effectiveAmount);
  const parsedQuantity = Number(effectiveQuantity);

  if (
    Number.isFinite(parsedAmount) &&
    parsedAmount > 0 &&
    Number.isFinite(parsedQuantity) &&
    parsedQuantity > 0
  ) {
    const derivedUnitPrice = calculateUnitPrice(parsedAmount, parsedQuantity);
    if (update.$set) {
      update.$set.unitPrice = derivedUnitPrice;
    } else {
      update.unitPrice = derivedUnitPrice;
    }
  }

  this.setUpdate(update);
});

const FuelEntry = mongoose.model("FuelEntry", fuelEntrySchema);

module.exports = FuelEntry;

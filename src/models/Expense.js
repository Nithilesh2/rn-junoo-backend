const mongoose = require("mongoose");

const EXPENSE_CATEGORIES = [
  "service",
  "repair",
  "tyres",
  "engine_oil",
  "insurance",
  "parking",
  "tolls_fines",
  "accessories",
  "documents_fees",
  "other",
];

const expenseSchema = new mongoose.Schema(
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
    category: {
      type: String,
      required: [true, "Expense category is required"],
      trim: true,
      lowercase: true,
      enum: {
        values: EXPENSE_CATEGORIES,
        message: `Category must be one of: ${EXPENSE_CATEGORIES.join(", ")}`,
      },
    },
    title: {
      type: String,
      required: [true, "Expense title is required"],
      trim: true,
    },
    amount: {
      type: Number,
      required: [true, "Expense amount is required"],
      validate: {
        validator: (value) => Number.isFinite(value) && value > 0,
        message: "Expense amount must be a finite number greater than 0",
      },
    },
    date: {
      type: Date,
      required: [true, "Expense date is required"],
      default: Date.now,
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

// Serves vehicle-specific expense history sorted newest-first, and user-scoped queries via the leftmost prefix
expenseSchema.index({ userId: 1, vehicleId: 1, date: -1 });

const Expense = mongoose.model("Expense", expenseSchema);

module.exports = Expense;

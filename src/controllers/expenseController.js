const mongoose = require("mongoose");
const Expense = require("../models/Expense");
const Vehicle = require("../models/Vehicle");

const ALLOWED_EXPENSE_FIELDS = [
  "vehicleId",
  "category",
  "title",
  "amount",
  "date",
  "notes",
];
const ALLOWED_CATEGORIES = Expense.schema.path("category").enumValues;
const VEHICLE_POPULATE_FIELDS = "type brand model registrationNumber";

const roundToTwo = (value) => Number(value.toFixed(2));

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

const parseMonthParam = (value) => {
  if (typeof value !== "string" || !/^\d{1,2}$/.test(value.trim())) {
    return null;
  }
  const parsed = Number(value.trim());
  return Number.isInteger(parsed) && parsed >= 1 && parsed <= 12 ? parsed : null;
};

const parseYearParam = (value) => {
  if (typeof value !== "string" || !/^\d{4}$/.test(value.trim())) {
    return null;
  }
  const parsed = Number(value.trim());
  return Number.isInteger(parsed) && parsed >= 1000 && parsed <= 9999
    ? parsed
    : null;
};

const getPlainBody = (req) =>
  req.body && typeof req.body === "object" && !Array.isArray(req.body)
    ? req.body
    : null;

const getUnsupportedFields = (body) =>
  Object.keys(body).filter((key) => !ALLOWED_EXPENSE_FIELDS.includes(key));

const addExpense = async (req, res) => {
  try {
    const body = getPlainBody(req);
    if (!body) {
      return res.status(400).json({
        success: false,
        message: "Request body must be a valid JSON object",
      });
    }

    const unsupportedFields = getUnsupportedFields(body);
    if (unsupportedFields.length > 0) {
      return res.status(400).json({
        success: false,
        message: `Unsupported field(s) provided: ${unsupportedFields.join(", ")}`,
      });
    }

    const hasOwn = (key) => Object.prototype.hasOwnProperty.call(body, key);
    const { vehicleId, category, title, amount, date, notes } = body;

    if (
      vehicleId === undefined ||
      vehicleId === null ||
      category === undefined ||
      category === null ||
      title === undefined ||
      title === null ||
      amount === undefined ||
      amount === null
    ) {
      return res.status(400).json({
        success: false,
        message: "vehicleId, category, title, and amount are required",
      });
    }

    if (!isValidObjectId(vehicleId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid vehicle ID",
      });
    }

    const normalizedCategory =
      typeof category === "string" ? category.trim().toLowerCase() : "";
    if (!ALLOWED_CATEGORIES.includes(normalizedCategory)) {
      return res.status(400).json({
        success: false,
        message: `Category must be one of: ${ALLOWED_CATEGORIES.join(", ")}`,
      });
    }

    const trimmedTitle = typeof title === "string" ? title.trim() : "";
    if (!trimmedTitle) {
      return res.status(400).json({
        success: false,
        message: "Title must be a non-empty string",
      });
    }

    const parsedAmount = parseFiniteNumber(amount);
    if (parsedAmount === null || parsedAmount <= 0) {
      return res.status(400).json({
        success: false,
        message: "Amount must be a finite number greater than 0",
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

    let trimmedNotes;
    if (hasOwn("notes") && notes !== undefined && notes !== null) {
      if (typeof notes !== "string") {
        return res.status(400).json({
          success: false,
          message: "Notes must be a string",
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

    const expense = await Expense.create({
      userId,
      vehicleId: vehicle._id,
      category: normalizedCategory,
      title: trimmedTitle,
      amount: parsedAmount,
      date: parsedDate,
      ...(trimmedNotes !== undefined ? { notes: trimmedNotes } : {}),
    });

    return res.status(201).json({
      success: true,
      message: "Expense added successfully",
      data: expense,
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

    console.error("Error adding expense:", error);
    return res.status(500).json({
      success: false,
      message: "Internal server error",
    });
  }
};

const getExpenses = async (req, res) => {
  try {
    const userId = getAuthenticatedUserId(req);
    if (!userId) {
      return res.status(401).json({
        success: false,
        message: "Authentication required",
      });
    }

    const filter = { userId };
    const { vehicleId, category, month, year } = req.query;

    if (vehicleId !== undefined) {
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
      // Exclude orphaned expenses whose parent vehicle has been deleted.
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

    if (category !== undefined) {
      const normalizedCategory =
        typeof category === "string" ? category.trim().toLowerCase() : "";
      if (!ALLOWED_CATEGORIES.includes(normalizedCategory)) {
        return res.status(400).json({
          success: false,
          message: `Category must be one of: ${ALLOWED_CATEGORIES.join(", ")}`,
        });
      }
      filter.category = normalizedCategory;
    }

    if (month !== undefined || year !== undefined) {
      if (month !== undefined && year === undefined) {
        return res.status(400).json({
          success: false,
          message: "year query parameter is required when filtering by month",
        });
      }

      const parsedYear = parseYearParam(year);
      if (parsedYear === null) {
        return res.status(400).json({
          success: false,
          message: "year must be a valid four-digit year",
        });
      }

      if (month !== undefined) {
        const parsedMonth = parseMonthParam(month);
        if (parsedMonth === null) {
          return res.status(400).json({
            success: false,
            message: "month must be an integer between 1 and 12",
          });
        }

        filter.date = {
          $gte: new Date(Date.UTC(parsedYear, parsedMonth - 1, 1, 0, 0, 0, 0)),
          $lt: new Date(Date.UTC(parsedYear, parsedMonth, 1, 0, 0, 0, 0)),
        };
      } else {
        filter.date = {
          $gte: new Date(Date.UTC(parsedYear, 0, 1, 0, 0, 0, 0)),
          $lt: new Date(Date.UTC(parsedYear + 1, 0, 1, 0, 0, 0, 0)),
        };
      }
    }

    const expenses = await Expense.find(filter)
      .select("-__v")
      .sort({ date: -1, createdAt: -1 })
      .populate("vehicleId", VEHICLE_POPULATE_FIELDS);

    return res.status(200).json({
      success: true,
      count: expenses.length,
      data: expenses,
    });
  } catch (error) {
    if (error.name === "CastError") {
      return res.status(400).json({
        success: false,
        message: "Invalid query parameter",
      });
    }

    console.error("Error fetching expenses:", error);
    return res.status(500).json({
      success: false,
      message: "Internal server error",
    });
  }
};

const getExpenseById = async (req, res) => {
  try {
    const { id } = req.params;

    if (!isValidObjectId(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid expense ID",
      });
    }

    const userId = getAuthenticatedUserId(req);
    if (!userId) {
      return res.status(401).json({
        success: false,
        message: "Authentication required",
      });
    }

    const expense = await Expense.findOne({ _id: id, userId })
      .select("-__v")
      .populate("vehicleId", VEHICLE_POPULATE_FIELDS);

    if (!expense) {
      return res.status(404).json({
        success: false,
        message: "Expense not found",
      });
    }

    return res.status(200).json({
      success: true,
      data: expense,
    });
  } catch (error) {
    if (error.name === "CastError") {
      return res.status(400).json({
        success: false,
        message: "Invalid expense ID",
      });
    }

    console.error("Error fetching expense:", error);
    return res.status(500).json({
      success: false,
      message: "Internal server error",
    });
  }
};

const updateExpense = async (req, res) => {
  try {
    const { id } = req.params;

    if (!isValidObjectId(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid expense ID",
      });
    }

    const body = getPlainBody(req);
    if (!body) {
      return res.status(400).json({
        success: false,
        message: "Request body must be a valid JSON object",
      });
    }

    const unsupportedFields = getUnsupportedFields(body);
    if (unsupportedFields.length > 0) {
      return res.status(400).json({
        success: false,
        message: `Unsupported field(s) provided: ${unsupportedFields.join(", ")}`,
      });
    }

    const hasOwn = (key) => Object.prototype.hasOwnProperty.call(body, key);
    const setUpdates = {};
    const unsetUpdates = {};

    if (hasOwn("vehicleId")) {
      if (!isValidObjectId(body.vehicleId)) {
        return res.status(400).json({
          success: false,
          message: "Invalid vehicle ID",
        });
      }
      setUpdates.vehicleId = body.vehicleId;
    }

    if (hasOwn("category")) {
      const normalizedCategory =
        typeof body.category === "string"
          ? body.category.trim().toLowerCase()
          : "";
      if (!ALLOWED_CATEGORIES.includes(normalizedCategory)) {
        return res.status(400).json({
          success: false,
          message: `Category must be one of: ${ALLOWED_CATEGORIES.join(", ")}`,
        });
      }
      setUpdates.category = normalizedCategory;
    }

    if (hasOwn("title")) {
      const trimmedTitle =
        typeof body.title === "string" ? body.title.trim() : "";
      if (!trimmedTitle) {
        return res.status(400).json({
          success: false,
          message: "Title must be a non-empty string",
        });
      }
      setUpdates.title = trimmedTitle;
    }

    if (hasOwn("amount")) {
      const parsedAmount = parseFiniteNumber(body.amount);
      if (parsedAmount === null || parsedAmount <= 0) {
        return res.status(400).json({
          success: false,
          message: "Amount must be a finite number greater than 0",
        });
      }
      setUpdates.amount = parsedAmount;
    }

    if (hasOwn("date")) {
      const parsedDate = parseValidDate(body.date);
      if (!parsedDate) {
        return res.status(400).json({
          success: false,
          message: "Date must be a valid date",
        });
      }
      setUpdates.date = parsedDate;
    }

    if (hasOwn("notes")) {
      if (body.notes === null) {
        unsetUpdates.notes = 1;
      } else if (typeof body.notes !== "string") {
        return res.status(400).json({
          success: false,
          message: "Notes must be a string or null",
        });
      } else {
        setUpdates.notes = body.notes.trim();
      }
    }

    if (
      Object.keys(setUpdates).length === 0 &&
      Object.keys(unsetUpdates).length === 0
    ) {
      return res.status(400).json({
        success: false,
        message:
          "At least one valid field (vehicleId, category, title, amount, date, notes) must be provided",
      });
    }

    const userId = getAuthenticatedUserId(req);
    if (!userId) {
      return res.status(401).json({
        success: false,
        message: "Authentication required",
      });
    }

    const existingExpense = await Expense.findOne({ _id: id, userId });
    if (!existingExpense) {
      return res.status(404).json({
        success: false,
        message: "Expense not found",
      });
    }

    if (setUpdates.vehicleId) {
      const targetVehicle = await Vehicle.findOne({
        _id: setUpdates.vehicleId,
        userId,
      });
      if (!targetVehicle) {
        return res.status(404).json({
          success: false,
          message: "Target vehicle not found",
        });
      }
      setUpdates.vehicleId = targetVehicle._id;
    }

    const updateDoc = {};
    if (Object.keys(setUpdates).length > 0) {
      updateDoc.$set = setUpdates;
    }
    if (Object.keys(unsetUpdates).length > 0) {
      updateDoc.$unset = unsetUpdates;
    }

    const updatedExpense = await Expense.findOneAndUpdate(
      { _id: id, userId },
      updateDoc,
      {
        returnDocument: "after",
        runValidators: true,
        timestamps: true,
      }
    ).select("-__v");

    return res.status(200).json({
      success: true,
      message: "Expense updated successfully",
      data: updatedExpense,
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

    console.error("Error updating expense:", error);
    return res.status(500).json({
      success: false,
      message: "Internal server error",
    });
  }
};

const deleteExpense = async (req, res) => {
  try {
    const { id } = req.params;

    if (!isValidObjectId(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid expense ID",
      });
    }

    const userId = getAuthenticatedUserId(req);
    if (!userId) {
      return res.status(401).json({
        success: false,
        message: "Authentication required",
      });
    }

    const deletedExpense = await Expense.findOneAndDelete({ _id: id, userId });
    if (!deletedExpense) {
      return res.status(404).json({
        success: false,
        message: "Expense not found",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Expense deleted successfully",
    });
  } catch (error) {
    if (error.name === "CastError") {
      return res.status(400).json({
        success: false,
        message: "Invalid expense ID",
      });
    }

    console.error("Error deleting expense:", error);
    return res.status(500).json({
      success: false,
      message: "Internal server error",
    });
  }
};

const getExpenseSummary = async (req, res) => {
  try {
    const now = new Date();
    const { month, year, vehicleId } = req.query;

    let selectedMonth = now.getUTCMonth() + 1;
    let selectedYear = now.getUTCFullYear();

    if (month !== undefined) {
      selectedMonth = parseMonthParam(month);
      if (selectedMonth === null) {
        return res.status(400).json({
          success: false,
          message: "month must be an integer between 1 and 12",
        });
      }
    }

    if (year !== undefined) {
      selectedYear = parseYearParam(year);
      if (selectedYear === null) {
        return res.status(400).json({
          success: false,
          message: "year must be a valid four-digit year",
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

    const baseMatch = { userId };

    if (vehicleId !== undefined) {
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

      baseMatch.vehicleId = vehicle._id;
    } else {
      // Exclude orphaned expenses from deleted vehicles in summary totals.
      const userVehicles = await Vehicle.find({ userId }, { _id: 1 }).lean();
      baseMatch.vehicleId = { $in: userVehicles.map((vehicle) => vehicle._id) };
    }

    // Consistent UTC date boundaries: [startDate, endDate) and [prevStartDate, prevEndDate)
    const startDate = new Date(
      Date.UTC(selectedYear, selectedMonth - 1, 1, 0, 0, 0, 0)
    );
    const endDate = new Date(
      Date.UTC(selectedYear, selectedMonth, 1, 0, 0, 0, 0)
    );

    const prevMonth = selectedMonth === 1 ? 12 : selectedMonth - 1;
    const prevYear = selectedMonth === 1 ? selectedYear - 1 : selectedYear;
    const prevStartDate = new Date(
      Date.UTC(prevYear, prevMonth - 1, 1, 0, 0, 0, 0)
    );
    const prevEndDate = startDate;

    const [result] = await Expense.aggregate([
      {
        $match: {
          ...baseMatch,
          date: { $gte: prevStartDate, $lt: endDate },
        },
      },
      {
        $facet: {
          currentSummary: [
            { $match: { date: { $gte: startDate, $lt: endDate } } },
            {
              $group: {
                _id: null,
                totalExpense: { $sum: "$amount" },
                expenseCount: { $sum: 1 },
              },
            },
          ],
          previousSummary: [
            { $match: { date: { $gte: prevStartDate, $lt: prevEndDate } } },
            {
              $group: {
                _id: null,
                totalExpense: { $sum: "$amount" },
              },
            },
          ],
          categories: [
            { $match: { date: { $gte: startDate, $lt: endDate } } },
            {
              $group: {
                _id: "$category",
                total: { $sum: "$amount" },
                count: { $sum: 1 },
              },
            },
            { $sort: { total: -1, _id: 1 } },
          ],
        },
      },
    ]);

    const currentTotals = (result && result.currentSummary[0]) || {
      totalExpense: 0,
      expenseCount: 0,
    };
    const previousTotals = (result && result.previousSummary[0]) || {
      totalExpense: 0,
    };
    const rawCategories = (result && result.categories) || [];

    const totalExpense = roundToTwo(currentTotals.totalExpense);
    const previousMonthExpense = roundToTwo(previousTotals.totalExpense);
    const difference = roundToTwo(totalExpense - previousMonthExpense);

    // When previous month has no expenses: 0% if current is also 0, null if current > 0 (avoids division by zero)
    let percentageChange = null;
    if (previousMonthExpense > 0) {
      percentageChange = roundToTwo(
        ((totalExpense - previousMonthExpense) / previousMonthExpense) * 100
      );
    } else if (totalExpense === 0) {
      percentageChange = 0;
    }

    const categories = rawCategories.map((item) => ({
      category: item._id,
      total: roundToTwo(item.total),
      count: item.count,
      percentage:
        totalExpense > 0 ? roundToTwo((item.total / totalExpense) * 100) : 0,
    }));

    return res.status(200).json({
      success: true,
      data: {
        month: selectedMonth,
        year: selectedYear,
        totalExpense,
        previousMonthExpense,
        difference,
        percentageChange,
        expenseCount: currentTotals.expenseCount,
        categories,
      },
    });
  } catch (error) {
    if (error.name === "CastError") {
      return res.status(400).json({
        success: false,
        message: "Invalid query parameter",
      });
    }

    console.error("Error generating expense summary:", error);
    return res.status(500).json({
      success: false,
      message: "Internal server error",
    });
  }
};

module.exports = {
  addExpense,
  getExpenses,
  getExpenseById,
  updateExpense,
  deleteExpense,
  getExpenseSummary,
};

const express = require("express");
const { authenticate } = require("../middleware/authMiddleware");
const {
  addExpense,
  getExpenses,
  getExpenseById,
  updateExpense,
  deleteExpense,
  getExpenseSummary,
} = require("../controllers/expenseController");

const router = express.Router();

router.use(authenticate);

// Register /summary before /:id so "summary" is not interpreted as an expense ID
router.get("/summary", getExpenseSummary);

router.post("/", addExpense);
router.get("/", getExpenses);
router.get("/:id", getExpenseById);
router.put("/:id", updateExpense);
router.delete("/:id", deleteExpense);

module.exports = router;

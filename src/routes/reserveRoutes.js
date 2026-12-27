const express = require("express");
const { authenticate } = require("../middleware/authMiddleware");
const {
  addReserveEvent,
  getReserveEvents,
  deleteReserveEvent,
} = require("../controllers/reserveController");

const router = express.Router();

router.use(authenticate);

router.post("/", addReserveEvent);
router.get("/", getReserveEvents);
router.delete("/:id", deleteReserveEvent);

module.exports = router;

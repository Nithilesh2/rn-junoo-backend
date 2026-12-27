const express = require("express");
const { authenticate } = require("../middleware/authMiddleware");
const {
  addFuelEntry,
  getFuelEntries,
  getFuelEntryById,
  updateFuelEntry,
  deleteFuelEntry,
  getVehicleMileage,
} = require("../controllers/fuelController");

const router = express.Router();

router.use(authenticate);

// Register /mileage/:vehicleId before /:id to avoid route conflicts
router.get("/mileage/:vehicleId", getVehicleMileage);

router.post("/", addFuelEntry);
router.get("/", getFuelEntries);
router.get("/:id", getFuelEntryById);
router.put("/:id", updateFuelEntry);
router.delete("/:id", deleteFuelEntry);

module.exports = router;

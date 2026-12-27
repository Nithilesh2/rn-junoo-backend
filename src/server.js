
const express = require("express");
const dotenv = require("dotenv");
const cors = require("cors");
const mongoose = require("mongoose");

const connectDB = require("./config/database");
const { validateCognitoConfig } = require("./middleware/authMiddleware");
const vehicleRoutes = require("./routes/vehicleRoutes");
const fuelRoutes = require("./routes/fuelRoutes");
const expenseRoutes = require("./routes/expenseRoutes");
const reserveRoutes = require("./routes/reserveRoutes");

// Load environment variables
dotenv.config();
validateCognitoConfig();

const app = express();

// Middleware
app.use(cors());
app.use(express.json());

// Connect to MongoDB
connectDB();

// Public root route
app.get("/", (req, res) => {
  res.status(200).json({
    success: true,
    message: "Welcome to Junoo API!",
  });
});

// Readiness / health check endpoint for ECS Express Mode & load balancers
app.get("/health", (req, res) => {
  const isDbConnected = mongoose.connection.readyState === 1;

  if (!isDbConnected) {
    return res.status(503).json({
      success: false,
      status: "unhealthy",
      database: "disconnected",
    });
  }

  return res.status(200).json({
    success: true,
    status: "healthy",
    database: "connected",
  });
});

// Routes
app.use("/api/vehicles", vehicleRoutes);
app.use("/api/fuel", fuelRoutes);
app.use("/api/expenses", expenseRoutes);
app.use("/api/reserve-events", reserveRoutes);

// Server
const PORT = Number(process.env.PORT) || 5000;
const HOST = "0.0.0.0";

const server = app.listen(PORT, HOST, () => {
  console.log(`Junoo API running on http://${HOST}:${PORT}`);
});

// Graceful shutdown for ECS Fargate task termination
const shutdown = (signal) => {
  console.log(`${signal} received. Shutting down gracefully...`);
  server.close(async () => {
    try {
      await mongoose.connection.close();
      process.exit(0);
    } catch (error) {
      console.error("Error closing MongoDB connection:", error.message);
      process.exit(1);
    }
  });
};

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));

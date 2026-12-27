const roundToTwo = (value) => Number(value.toFixed(2));

const CHECKPOINT_LEVELS = ["reserve", "approx_1l", "approx_2l"];

const METHOD_LABELS = {
  full_tank: "Full Tank → Full Tank",
  reserve_to_reserve: "Reserve → Reserve",
  reserve: "Reserve → Reserve",
  approx_1l: "1L → 1L",
  approx_2l: "2L → 2L",
};

const getMethodLabel = (method) =>
  method && Object.prototype.hasOwnProperty.call(METHOD_LABELS, method)
    ? METHOD_LABELS[method]
    : null;

const getMileageUnit = (fuelType) => (fuelType === "cng" ? "km/kg" : "km/L");

const sortChronologically = (items) =>
  [...items].sort((a, b) => {
    const dateA = a && a.date ? new Date(a.date).getTime() : NaN;
    const dateB = b && b.date ? new Date(b.date).getTime() : NaN;

    if (Number.isFinite(dateA) && Number.isFinite(dateB) && dateA !== dateB) {
      return dateA - dateB;
    }

    const odoA = a && Number.isFinite(Number(a.odometer)) ? Number(a.odometer) : 0;
    const odoB = b && Number.isFinite(Number(b.odometer)) ? Number(b.odometer) : 0;
    if (odoA !== odoB) {
      return odoA - odoB;
    }

    const createdA = a && a.createdAt ? new Date(a.createdAt).getTime() : 0;
    const createdB = b && b.createdAt ? new Date(b.createdAt).getTime() : 0;
    return createdA - createdB;
  });

const buildEmptyResult = (unit = null, warning = null, extras = {}) => {
  const result = {
    hasMileageData: false,
    averageMileage: null,
    unit,
    completedIntervals: 0,
    lastCalculatedAt: null,
    intervals: [],
    ...extras,
  };

  if (warning) {
    result.warning = warning;
  }

  return result;
};

/**
 * Calculates estimated reserve-to-reserve mileage from partial or full refills.
 *
 * Rules:
 * - Reserve events (low-fuel warnings) define interval boundaries (R1 -> R2).
 * - Distance = R2.odometer - R1.odometer (must be strictly positive).
 * - Fuel consumed = sum of all FuelEntry quantities recorded in [R1.date, R2.date)
 *   whose odometer readings lie within [R1.odometer, R2.odometer].
 * - Mixed fuel types (e.g. petrol + cng) are rejected to avoid combining incompatible units.
 * - Incomplete intervals (before first reserve or after latest reserve) are excluded.
 * - Duplicate/decreasing reserve odometers or intervals with zero/missing/invalid fuel entries
 *   are skipped without producing misleading mileage values.
 * - Overall mileage is weighted: totalValidDistance / totalFuelConsumed.
 */
const calculateReserveToReserveMileage = (fuelEntries = [], reserveEvents = []) => {
  const validInputEntries = Array.isArray(fuelEntries) ? fuelEntries : [];
  const validInputReserves = Array.isArray(reserveEvents) ? reserveEvents : [];

  const fuelTypes = new Set(
    validInputEntries
      .map((entry) =>
        entry && typeof entry.fuelType === "string"
          ? entry.fuelType.trim().toLowerCase()
          : ""
      )
      .filter(Boolean)
  );

  if (fuelTypes.size > 1) {
    return buildEmptyResult(
      null,
      `Mixed fuel types detected (${[...fuelTypes].join(", ")}). Mileage calculation requires consistent fuel type entries.`,
      {
        method: "reserve_to_reserve",
        methodLabel: getMethodLabel("reserve_to_reserve"),
        isEstimated: true,
        status: "mixed_fuel_types",
        reserveEventCount: validInputReserves.length,
      }
    );
  }

  const singleFuelType = fuelTypes.size === 1 ? [...fuelTypes][0] : null;
  const unit = singleFuelType ? getMileageUnit(singleFuelType) : null;

  if (validInputReserves.length < 2 || validInputEntries.length === 0) {
    return buildEmptyResult(unit, null, {
      method: "reserve_to_reserve",
      methodLabel: getMethodLabel("reserve_to_reserve"),
      isEstimated: true,
      status: "collecting_data",
      reserveEventCount: validInputReserves.length,
    });
  }

  const sortedReserves = sortChronologically(validInputReserves);
  const sortedEntries = sortChronologically(validInputEntries);

  let totalDistance = 0;
  let totalFuelConsumed = 0;
  const intervals = [];

  for (let i = 0; i < sortedReserves.length - 1; i += 1) {
    const startReserve = sortedReserves[i];
    const endReserve = sortedReserves[i + 1];

    const startDateMs = startReserve?.date
      ? new Date(startReserve.date).getTime()
      : NaN;
    const endDateMs = endReserve?.date
      ? new Date(endReserve.date).getTime()
      : NaN;
    const startOdo = Number(startReserve?.odometer);
    const endOdo = Number(endReserve?.odometer);

    if (
      !Number.isFinite(startDateMs) ||
      !Number.isFinite(endDateMs) ||
      !Number.isFinite(startOdo) ||
      !Number.isFinite(endOdo) ||
      startOdo < 0 ||
      endOdo <= startOdo ||
      endDateMs < startDateMs
    ) {
      continue;
    }

    const distance = endOdo - startOdo;

    // Collect all fuel entries inside [startReserve.date, endReserve.date)
    const intervalEntries = sortedEntries.filter((entry) => {
      const entryDateMs = entry?.date ? new Date(entry.date).getTime() : NaN;
      if (!Number.isFinite(entryDateMs)) return false;

      if (endDateMs === startDateMs) {
        return false;
      }

      return entryDateMs >= startDateMs && entryDateMs < endDateMs;
    });

    if (intervalEntries.length === 0) {
      continue;
    }

    let intervalFuel = 0;
    let intervalValid = true;
    let lastOdometer = startOdo;

    for (const entry of intervalEntries) {
      const quantity = Number(entry?.quantity);
      const odometer = Number(entry?.odometer);

      if (
        !Number.isFinite(quantity) ||
        quantity <= 0 ||
        !Number.isFinite(odometer) ||
        odometer < startOdo ||
        odometer > endOdo ||
        odometer < lastOdometer
      ) {
        intervalValid = false;
        break;
      }

      intervalFuel += quantity;
      lastOdometer = odometer;
    }

    if (!intervalValid || intervalFuel <= 0) {
      continue;
    }

    totalDistance += distance;
    totalFuelConsumed += intervalFuel;

    intervals.push({
      startOdometer: startOdo,
      endOdometer: endOdo,
      startDate: new Date(startDateMs).toISOString(),
      endDate: new Date(endDateMs).toISOString(),
      distance: roundToTwo(distance),
      fuelConsumed: roundToTwo(intervalFuel),
      refillCount: intervalEntries.length,
      mileage: roundToTwo(distance / intervalFuel),
      isEstimated: true,
    });
  }

  if (intervals.length === 0 || totalDistance <= 0 || totalFuelConsumed <= 0) {
    return buildEmptyResult(unit, null, {
      method: "reserve_to_reserve",
      methodLabel: getMethodLabel("reserve_to_reserve"),
      isEstimated: true,
      status: "collecting_data",
      reserveEventCount: sortedReserves.length,
    });
  }

  return {
    hasMileageData: true,
    averageMileage: roundToTwo(totalDistance / totalFuelConsumed),
    unit,
    method: "reserve_to_reserve",
    methodLabel: getMethodLabel("reserve_to_reserve"),
    isEstimated: true,
    status: "ready",
    reserveEventCount: sortedReserves.length,
    completedIntervals: intervals.length,
    lastCalculatedAt: new Date().toISOString(),
    intervals,
  };
};

/**
 * Legacy full-tank-to-full-tank mileage calculation preserved for backward compatibility.
 */
const calculateMileage = (entries) => {
  if (!Array.isArray(entries) || entries.length === 0) {
    return buildEmptyResult(null, null, {
      method: "full_tank",
      methodLabel: getMethodLabel("full_tank"),
      isEstimated: false,
      status: "collecting_data",
    });
  }

  const sortedEntries = sortChronologically(entries);

  const fuelTypes = new Set(
    sortedEntries
      .map((entry) =>
        entry && typeof entry.fuelType === "string"
          ? entry.fuelType.trim().toLowerCase()
          : ""
      )
      .filter(Boolean)
  );

  if (fuelTypes.size > 1) {
    return buildEmptyResult(
      null,
      `Mixed fuel types detected (${[...fuelTypes].join(", ")}). Mileage calculation requires consistent fuel type entries.`,
      {
        method: "full_tank",
        methodLabel: getMethodLabel("full_tank"),
        isEstimated: false,
        status: "mixed_fuel_types",
      }
    );
  }

  const singleFuelType = fuelTypes.size === 1 ? [...fuelTypes][0] : null;
  const unit = singleFuelType ? getMileageUnit(singleFuelType) : null;

  let baseline = null;
  let lastOdometer = null;
  let fuelSinceBaseline = 0;

  let totalDistance = 0;
  let totalFuelConsumed = 0;
  const intervals = [];

  for (const entry of sortedEntries) {
    const dateMs = entry && entry.date ? new Date(entry.date).getTime() : NaN;
    const odometer = entry ? Number(entry.odometer) : NaN;
    const quantity = entry ? Number(entry.quantity) : NaN;
    const isFullTank = Boolean(entry && entry.isFullTank === true);

    const isEntryValid =
      entry !== null &&
      typeof entry === "object" &&
      Number.isFinite(dateMs) &&
      Number.isFinite(odometer) &&
      odometer >= 0 &&
      Number.isFinite(quantity) &&
      quantity > 0;

    if (!isEntryValid) {
      baseline = null;
      lastOdometer = null;
      fuelSinceBaseline = 0;
      continue;
    }

    if (!baseline) {
      if (isFullTank) {
        baseline = { ...entry, odometer, dateMs };
        lastOdometer = odometer;
        fuelSinceBaseline = 0;
      }
      continue;
    }

    if (odometer < lastOdometer) {
      baseline = null;
      lastOdometer = null;
      fuelSinceBaseline = 0;
      continue;
    }

    fuelSinceBaseline += quantity;
    lastOdometer = odometer;

    if (isFullTank) {
      const distance = odometer - baseline.odometer;

      if (distance > 0 && fuelSinceBaseline > 0) {
        const intervalMileage = roundToTwo(distance / fuelSinceBaseline);

        totalDistance += distance;
        totalFuelConsumed += fuelSinceBaseline;

        intervals.push({
          startOdometer: baseline.odometer,
          endOdometer: odometer,
          distance: roundToTwo(distance),
          fuelConsumed: roundToTwo(fuelSinceBaseline),
          mileage: intervalMileage,
        });
      }

      baseline = { ...entry, odometer, dateMs };
      lastOdometer = odometer;
      fuelSinceBaseline = 0;
    }
  }

  if (intervals.length === 0 || totalDistance <= 0 || totalFuelConsumed <= 0) {
    return buildEmptyResult(unit, null, {
      method: "full_tank",
      methodLabel: getMethodLabel("full_tank"),
      isEstimated: false,
      status: "collecting_data",
    });
  }

  return {
    hasMileageData: true,
    averageMileage: roundToTwo(totalDistance / totalFuelConsumed),
    unit,
    method: "full_tank",
    methodLabel: getMethodLabel("full_tank"),
    isEstimated: false,
    status: "ready",
    completedIntervals: intervals.length,
    lastCalculatedAt: new Date().toISOString(),
    intervals,
  };
};

/**
 * Summarizes user-supplied reserve distances (distance ridden after reserve warning
 * before refuelling). Entries without an explicit reserveDistanceKm are excluded
 * (never treated as zero). Does not affect mileage calculations.
 */
const calculateReserveDistanceInsights = (fuelEntries = []) => {
  if (!Array.isArray(fuelEntries) || fuelEntries.length === 0) {
    return {
      hasReserveDistanceData: false,
      count: 0,
      averageReserveDistanceKm: null,
      totalReserveDistanceKm: 0,
      minReserveDistanceKm: null,
      maxReserveDistanceKm: null,
    };
  }

  const values = fuelEntries
    .map((entry) => {
      if (
        !entry ||
        entry.reserveDistanceKm === undefined ||
        entry.reserveDistanceKm === null
      ) {
        return null;
      }
      const parsed = Number(entry.reserveDistanceKm);
      return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
    })
    .filter((v) => v !== null);

  if (values.length === 0) {
    return {
      hasReserveDistanceData: false,
      count: 0,
      averageReserveDistanceKm: null,
      totalReserveDistanceKm: 0,
      minReserveDistanceKm: null,
      maxReserveDistanceKm: null,
    };
  }

  const total = values.reduce((sum, v) => sum + v, 0);
  return {
    hasReserveDistanceData: true,
    count: values.length,
    averageReserveDistanceKm: roundToTwo(total / values.length),
    totalReserveDistanceKm: roundToTwo(total),
    minReserveDistanceKm: roundToTwo(Math.min(...values)),
    maxReserveDistanceKm: roundToTwo(Math.max(...values)),
  };
};

const calculateSingleCheckpointLevel = (timeline, level) => {
  let baseline = null;
  let lastOdometer = null;
  let fuelSinceBaseline = 0;
  let intervalValid = true;
  let refillCount = 0;

  let totalDistance = 0;
  let totalFuelConsumed = 0;
  const intervals = [];

  for (const item of timeline) {
    const isFuel = item.kind === "fuel";
    const matchesLevel = item.checkpoint === level;
    const odometer = item.odometer;
    const dateMs = item.dateMs;

    if (!Number.isFinite(dateMs) || !Number.isFinite(odometer) || odometer < 0) {
      baseline = null;
      lastOdometer = null;
      fuelSinceBaseline = 0;
      intervalValid = true;
      refillCount = 0;
      continue;
    }

    if (baseline && matchesLevel) {
      // Closing checkpoint of the SAME level completes the interval
      const distance = odometer - baseline.odometer;

      // Avoid discarding fuel already logged at the same odometer by a duplicate ReserveEvent
      if (!isFuel && distance === 0 && odometer === lastOdometer) {
        continue;
      }

      if (
        intervalValid &&
        odometer >= lastOdometer &&
        distance > 0 &&
        fuelSinceBaseline > 0
      ) {
        totalDistance += distance;
        totalFuelConsumed += fuelSinceBaseline;
        intervals.push({
          checkpoint: level,
          startOdometer: baseline.odometer,
          endOdometer: odometer,
          startDate: new Date(baseline.dateMs).toISOString(),
          endDate: new Date(dateMs).toISOString(),
          distance: roundToTwo(distance),
          fuelConsumed: roundToTwo(fuelSinceBaseline),
          refillCount,
          mileage: roundToTwo(distance / fuelSinceBaseline),
          isEstimated: true,
        });
      }

      // Advance baseline to this checkpoint (including any fuel purchased at this stop)
      if (isFuel && (!Number.isFinite(item.quantity) || item.quantity <= 0)) {
        baseline = null;
        lastOdometer = null;
        fuelSinceBaseline = 0;
        intervalValid = true;
        refillCount = 0;
      } else {
        baseline = { odometer, dateMs };
        lastOdometer = odometer;
        fuelSinceBaseline = isFuel ? item.quantity : 0;
        intervalValid = true;
        refillCount = isFuel ? 1 : 0;
      }
      continue;
    }

    if (!baseline) {
      if (matchesLevel) {
        if (isFuel && (!Number.isFinite(item.quantity) || item.quantity <= 0)) {
          continue;
        }
        baseline = { odometer, dateMs };
        lastOdometer = odometer;
        fuelSinceBaseline = isFuel ? item.quantity : 0;
        intervalValid = true;
        refillCount = isFuel ? 1 : 0;
      }
      continue;
    }

    // Inside an open interval: check odometer monotonicity & accumulate fuel purchased
    if (odometer < lastOdometer) {
      intervalValid = false;
    } else {
      lastOdometer = odometer;
    }

    if (isFuel) {
      if (!Number.isFinite(item.quantity) || item.quantity <= 0) {
        intervalValid = false;
      } else {
        fuelSinceBaseline += item.quantity;
        refillCount += 1;
      }
    }
  }

  const hasData =
    intervals.length > 0 && totalDistance > 0 && totalFuelConsumed > 0;

  return {
    checkpoint: level,
    method: level,
    methodLabel: getMethodLabel(level),
    isEstimated: true,
    status: hasData ? "ready" : "collecting_data",
    hasMileageData: hasData,
    averageMileage: hasData
      ? roundToTwo(totalDistance / totalFuelConsumed)
      : null,
    totalDistance: roundToTwo(totalDistance),
    totalFuelConsumed: roundToTwo(totalFuelConsumed),
    completedIntervals: intervals.length,
    intervals,
  };
};

/**
 * Calculates estimated checkpoint-to-checkpoint mileage for matching fuel-level
 * checkpoints ONLY: reserve -> reserve, approx_1l -> approx_1l, approx_2l -> approx_2l.
 *
 * Legacy ReserveEvent documents are treated as "reserve" checkpoints without fuel purchase.
 * Never mixes different checkpoint levels in a single interval.
 */
const calculateCheckpointMileage = (fuelEntries = [], reserveEvents = []) => {
  const validInputEntries = Array.isArray(fuelEntries) ? fuelEntries : [];
  const validInputReserves = Array.isArray(reserveEvents) ? reserveEvents : [];

  const fuelTypes = new Set(
    validInputEntries
      .map((entry) =>
        entry && typeof entry.fuelType === "string"
          ? entry.fuelType.trim().toLowerCase()
          : ""
      )
      .filter(Boolean)
  );

  if (fuelTypes.size > 1) {
    return buildEmptyResult(
      null,
      `Mixed fuel types detected (${[...fuelTypes].join(", ")}). Mileage calculation requires consistent fuel type entries.`,
      {
        method: "checkpoint",
        methodLabel: null,
        isEstimated: true,
        status: "mixed_fuel_types",
        activeCheckpoint: null,
        reserveEventCount: validInputReserves.length,
        byCheckpoint: {},
      }
    );
  }

  const singleFuelType = fuelTypes.size === 1 ? [...fuelTypes][0] : null;
  const unit = singleFuelType ? getMileageUnit(singleFuelType) : null;

  const timeline = [
    ...validInputEntries.map((entry) => ({
      kind: "fuel",
      date: entry?.date,
      dateMs: entry?.date ? new Date(entry.date).getTime() : NaN,
      odometer: entry ? Number(entry.odometer) : NaN,
      quantity: entry ? Number(entry.quantity) : NaN,
      createdAt: entry?.createdAt,
      checkpoint:
        typeof entry?.fuelLevelCheckpoint === "string" &&
        CHECKPOINT_LEVELS.includes(entry.fuelLevelCheckpoint.trim().toLowerCase())
          ? entry.fuelLevelCheckpoint.trim().toLowerCase()
          : null,
    })),
    ...validInputReserves.map((ev) => ({
      kind: "reserve_event",
      date: ev?.date,
      dateMs: ev?.date ? new Date(ev.date).getTime() : NaN,
      odometer: ev ? Number(ev.odometer) : NaN,
      quantity: 0,
      createdAt: ev?.createdAt,
      checkpoint: "reserve",
    })),
  ];

  const sortedTimeline = sortChronologically(timeline);

  const byCheckpoint = {};
  let bestLevel = null;

  for (const level of CHECKPOINT_LEVELS) {
    const levelResult = calculateSingleCheckpointLevel(sortedTimeline, level);
    byCheckpoint[level] = levelResult;

    // Pick the checkpoint level with the most completed intervals (tie-break: reserve -> approx_1l -> approx_2l)
    if (
      levelResult.hasMileageData &&
      (!bestLevel ||
        levelResult.completedIntervals > byCheckpoint[bestLevel].completedIntervals)
    ) {
      bestLevel = level;
    }
  }

  if (!bestLevel) {
    return buildEmptyResult(unit, null, {
      method: "checkpoint",
      methodLabel: null,
      isEstimated: true,
      status: "collecting_data",
      activeCheckpoint: null,
      reserveEventCount: validInputReserves.length,
      byCheckpoint,
    });
  }

  const chosen = byCheckpoint[bestLevel];

  return {
    hasMileageData: true,
    averageMileage: chosen.averageMileage,
    unit,
    method: "checkpoint",
    methodLabel: getMethodLabel(bestLevel),
    isEstimated: true,
    status: "ready",
    activeCheckpoint: bestLevel,
    reserveEventCount: validInputReserves.length,
    completedIntervals: chosen.completedIntervals,
    lastCalculatedAt: new Date().toISOString(),
    intervals: chosen.intervals,
    byCheckpoint,
  };
};

module.exports = {
  calculateMileage,
  calculateReserveToReserveMileage,
  calculateCheckpointMileage,
  calculateReserveDistanceInsights,
  CHECKPOINT_LEVELS,
  METHOD_LABELS,
  getMethodLabel,
  getMileageUnit,
};

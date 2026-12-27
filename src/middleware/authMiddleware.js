const { CognitoJwtVerifier } = require("aws-jwt-verify");

const REQUIRED_ENV_VARS = [
  "COGNITO_REGION",
  "COGNITO_USER_POOL_ID",
  "COGNITO_CLIENT_ID",
];

let cachedVerifier = null;
let cachedConfigKey = null;

const getCognitoConfig = () => {
  const region =
    typeof process.env.COGNITO_REGION === "string"
      ? process.env.COGNITO_REGION.trim()
      : "";
  const userPoolId =
    typeof process.env.COGNITO_USER_POOL_ID === "string"
      ? process.env.COGNITO_USER_POOL_ID.trim()
      : "";
  const clientId =
    typeof process.env.COGNITO_CLIENT_ID === "string"
      ? process.env.COGNITO_CLIENT_ID.trim()
      : "";

  const missing = [];
  if (!region) missing.push("COGNITO_REGION");
  if (!userPoolId) missing.push("COGNITO_USER_POOL_ID");
  if (!clientId) missing.push("COGNITO_CLIENT_ID");

  if (missing.length > 0) {
    return {
      isValid: false,
      missing,
      error: `Missing required Cognito environment variable(s): ${missing.join(", ")}`,
    };
  }

  if (!userPoolId.startsWith(`${region}_`)) {
    return {
      isValid: false,
      missing: [],
      error:
        "COGNITO_USER_POOL_ID must belong to COGNITO_REGION (expected format: <region>_<poolId>)",
    };
  }

  const issuer = `https://cognito-idp.${region}.amazonaws.com/${userPoolId}`;

  return {
    isValid: true,
    missing: [],
    region,
    userPoolId,
    clientId,
    issuer,
  };
};

const getVerifier = (config) => {
  const configKey = `${config.region}|${config.userPoolId}|${config.clientId}`;

  if (!cachedVerifier || cachedConfigKey !== configKey) {
    cachedVerifier = CognitoJwtVerifier.create({
      userPoolId: config.userPoolId,
      tokenUse: "access",
      clientId: config.clientId,
    });
    cachedConfigKey = configKey;
  }

  return cachedVerifier;
};

const extractBearerToken = (authHeader) => {
  if (typeof authHeader !== "string" || authHeader.length === 0) {
    return null;
  }

  const parts = authHeader.split(" ");
  if (parts.length !== 2 || parts[0] !== "Bearer" || parts[1].trim() === "") {
    return null;
  }

  // Reject tokens containing whitespace or control characters
  if (/\s/.test(parts[1])) {
    return null;
  }

  return parts[1];
};

const validateCognitoConfig = () => {
  const config = getCognitoConfig();
  if (!config.isValid) {
    console.warn(`[Auth] ${config.error}. Protected routes will reject requests until configured.`);
  }
  return config;
};

const authenticate = async (req, res, next) => {
  const config = getCognitoConfig();
  if (!config.isValid) {
    return res.status(500).json({
      success: false,
      message: "Authentication service is not configured",
    });
  }

  const token = extractBearerToken(req.headers.authorization);
  if (!token) {
    return res.status(401).json({
      success: false,
      message: "Authorization header with Bearer token is required",
    });
  }

  try {
    const verifier = getVerifier(config);
    const payload = await verifier.verify(token);

    // Explicit defense-in-depth checks on verified Cognito access-token claims
    const hasValidIssuer = payload && payload.iss === config.issuer;
    const hasValidTokenUse = payload && payload.token_use === "access";
    const hasValidClientId = payload && payload.client_id === config.clientId;
    const hasValidSub =
      payload &&
      typeof payload.sub === "string" &&
      payload.sub.trim().length > 0;

    if (
      !hasValidIssuer ||
      !hasValidTokenUse ||
      !hasValidClientId ||
      !hasValidSub
    ) {
      return res.status(401).json({
        success: false,
        message: "Invalid or expired token",
      });
    }

    req.user = {
      sub: payload.sub.trim(),
      clientId: payload.client_id,
      tokenUse: payload.token_use,
      ...(typeof payload.scope === "string" ? { scope: payload.scope } : {}),
      ...(typeof payload.username === "string"
        ? { username: payload.username }
        : {}),
    };

    return next();
  } catch {
    // Never log tokens, authorization headers, or internal verification errors
    return res.status(401).json({
      success: false,
      message: "Invalid or expired token",
    });
  }
};

module.exports = {
  authenticate,
  getCognitoConfig,
  validateCognitoConfig,
  REQUIRED_ENV_VARS,
};

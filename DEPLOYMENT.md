# Deploying Junoo Backend to Amazon ECS Express Mode (AWS Fargate)

This guide covers building the Docker image for `junoo-backend`, pushing it to Amazon ECR, and deploying it with **Amazon ECS Express Mode** on AWS Fargate.

## Container Summary

- **Base image:** `node:24-alpine` (Node.js LTS, runs as non-root `node` user)
- **Start command:** `npm start` (`node src/server.js`)
- **Bind address:** `0.0.0.0`
- **Container port:** `5000` (overridable via `PORT`)
- **Health-check path:** `GET /health`
  - Returns `200 OK` (`{ "success": true, "status": "healthy", "database": "connected" }`) when MongoDB Atlas is connected.
  - Returns `503 Service Unavailable` (`{ "success": false, "status": "unhealthy", "database": "disconnected" }`) when disconnected.
- **Public root route:** `GET /`

## Required Environment Variables

Configure these in **Amazon ECS Express Mode**. Never bake `.env` into the Docker image or commit real values to Git.

| Variable | Required | Secret? | Description |
| --- | --- | --- | --- |
| `PORT` | Optional (default `5000`) | No | Port Express listens on. Must match the ECS container port. |
| `MONGODB_URI` | Yes | **Yes** | MongoDB Atlas SRV connection string. Store in AWS Secrets Manager or SSM Parameter Store (SecureString). |
| `COGNITO_REGION` | Yes | No | AWS region of the Cognito User Pool (e.g. `ap-south-1`). |
| `COGNITO_USER_POOL_ID` | Yes | No | Cognito User Pool ID (format: `<region>_<poolId>`). |
| `COGNITO_CLIENT_ID` | Yes | No | Cognito App Client ID used by the Junoo mobile app. |

## Prerequisites

- AWS account with permissions for ECR, ECS Express Mode, IAM, CloudWatch Logs, and Secrets Manager / SSM Parameter Store.
- AWS CLI v2 configured (`aws configure`).
- Docker installed and running locally.
- MongoDB Atlas cluster accessible from AWS Fargate.

> **MongoDB Atlas Network Access:** Fargate tasks in ECS Express Mode run on dynamic IPs unless routed through a NAT Gateway with an Elastic IP. Either route egress through a NAT Gateway and allowlist its Elastic IP in MongoDB Atlas Network Access, or configure VPC Peering / AWS PrivateLink with Atlas.

> **DNS Note:** `src/config/database.js` currently sets `dns.setServers(["8.8.8.8", "1.1.1.1"])` for MongoDB SRV lookups. This works when tasks have outbound UDP/TCP port 53 access to public DNS. If you later deploy into locked-down private subnets that block external DNS, remove that line so Node uses the VPC resolver (AmazonProvidedDNS).

## 1. Build and Test Locally (Optional)

Run from `junoo-backend/`:

```bash
docker build -t junoo-backend:latest .
```

Run locally using your existing `.env` file (mounted at runtime, never copied into the image):

```bash
docker run --rm -p 5000:5000 --env-file .env junoo-backend:latest
```

Verify health in another terminal:

```bash
curl http://localhost:5000/health
curl http://localhost:5000/api/vehicles
```

Expected:
- `GET /health` → HTTP `200` with `"status": "healthy"`
- `GET /api/vehicles` → HTTP `401` (Cognito auth active)

## 2. Create an Amazon ECR Repository and Push the Image

Replace `<AWS_REGION>` (e.g. `ap-south-1`) and `<AWS_ACCOUNT_ID>`:

```bash
aws ecr create-repository --repository-name junoo-backend --region <AWS_REGION>

aws ecr get-login-password --region <AWS_REGION> \
  | docker login --username AWS --password-stdin <AWS_ACCOUNT_ID>.dkr.ecr.<AWS_REGION>.amazonaws.com

docker tag junoo-backend:latest <AWS_ACCOUNT_ID>.dkr.ecr.<AWS_REGION>.amazonaws.com/junoo-backend:latest

docker push <AWS_ACCOUNT_ID>.dkr.ecr.<AWS_REGION>.amazonaws.com/junoo-backend:latest
```

For repeatable deployments, tag images with a version or Git commit SHA (for example, `junoo-backend:v1.0.0`).

## 3. Deploy Using Amazon ECS Express Mode

1. Open the **Amazon ECS console** in your target region.
2. Create or select a cluster, then choose **Create Express Mode service** (or follow the ECS Express Mode wizard).
3. Configure **Container**:
   - **Image URI:** `<AWS_ACCOUNT_ID>.dkr.ecr.<AWS_REGION>.amazonaws.com/junoo-backend:latest`
   - **Container port:** `5000`
4. Configure **Health check**:
   - **Path:** `/health`
   - Ensure the grace period covers MongoDB connection startup (at least 30 seconds).
5. Configure **Environment variables & secrets**:
   - Plain environment variables: `PORT=5000`, `COGNITO_REGION`, `COGNITO_USER_POOL_ID`, `COGNITO_CLIENT_ID`.
   - Secret: `MONGODB_URI` injected from **AWS Secrets Manager** (recommended) or **SSM Parameter Store (SecureString)**.
   - Ensure the ECS **Task Execution Role** has permission to read that secret and pull from ECR.
6. Choose your compute sizing (e.g. `0.25 vCPU` / `0.5 GB` or `0.5 vCPU` / `1 GB` RAM for initial rollout) and create the service.
7. Wait for the service health check to turn healthy and copy the generated HTTPS endpoint URL.

## 4. Verify the Deployment

```bash
curl https://<your-ecs-service-url>/
curl https://<your-ecs-service-url>/health
curl -i https://<your-ecs-service-url>/api/vehicles
```

Expected:
- `GET /` → `200 OK`
- `GET /health` → `200 OK` (`"status": "healthy"`, `"database": "connected"`)
- `GET /api/vehicles` (no token) → `401 Unauthorized`

## 5. Mobile App Cutover (Later Step)

Do **not** update the mobile app until the checks above succeed. When ready, set `EXPO_PUBLIC_API_URL` in `Juno/.env` to the HTTPS URL provided by ECS Express Mode.

## Security Notes

- `.env`, `.env.*`, private keys, and credentials are excluded via `.gitignore` and `.dockerignore`.
- The container runs as the non-root `node` user with production dependencies only (`npm ci --omit=dev`).
- Review CORS (`app.use(cors())` in `src/server.js`) before adding any browser-based frontend clients; restrict allowed origins explicitly if web origins are needed.

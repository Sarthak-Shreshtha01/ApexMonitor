import mongoose, { Schema, Document } from 'mongoose';
import { DAY_SECONDS, LOG_RETENTION_DAYS } from '@shared/constants/retention';

export interface IApiLog extends Document {
  reqId: string;
  projectId: string;
  method: string;
  endpoint: string;
  statusCode: number;
  latencyMs: number;
  ip: string;
  userAgent: string;
  region: string;
  timestamp: Date;
  sdkVersion: string;
  tags: string[];
}

const ApiLogSchema = new Schema<IApiLog>(
  {
    reqId: { type: String, required: true, unique: true, index: true },
    projectId: { type: String, required: true, index: true },
    method: { type: String, required: true, enum: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'] },
    endpoint: { type: String, required: true, maxlength: 512 },
    statusCode: { type: Number, required: true, min: 100, max: 599 },
    latencyMs: { type: Number, required: true, min: 0 },
    ip: { type: String, required: true },
    userAgent: { type: String, default: '', maxlength: 512 },
    region: { type: String, default: 'XX' },
    timestamp: { type: Date, required: true },
    sdkVersion: { type: String, default: 'unknown' },
    tags: { type: [String], default: [], validate: (v: string[]) => v.length <= 10 },
  },
  {
    collection: 'api_logs',
    timestamps: false, // We manage 'timestamp' manually from the SDK payload
  },
);

// Optimization: Compound indexes for fast dashboard drill-downs
export const SUMMARY_INDEX = 'logs_summary_covering';

ApiLogSchema.index({ projectId: 1, timestamp: -1 });
ApiLogSchema.index({ projectId: 1, endpoint: 1, timestamp: -1 });
ApiLogSchema.index({ projectId: 1, statusCode: 1, timestamp: -1 });
// Covers the Logs page summary (count, errors, average latency) for the time, status and method
// filters, so it is answered from the index without reading documents (LogsRepository).
ApiLogSchema.index({ projectId: 1, timestamp: -1, statusCode: 1, method: 1, latencyMs: 1 }, { name: SUMMARY_INDEX });

// Retention: Mongo deletes request logs LOG_RETENTION_DAYS after their timestamp.
ApiLogSchema.index({ timestamp: 1 }, { expireAfterSeconds: LOG_RETENTION_DAYS * DAY_SECONDS });

export const ApiLog = mongoose.model<IApiLog>('ApiLog', ApiLogSchema);

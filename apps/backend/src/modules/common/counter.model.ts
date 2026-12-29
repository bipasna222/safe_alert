import { Schema, model } from 'mongoose';

/**
 * Atomic named counters, used for human-readable identifiers such as police case numbers.
 * `$inc` with upsert is atomic in MongoDB, so two concurrent requests can never receive the
 * same number (unlike "count documents + 1").
 */

interface ICounter {
  _id: string;
  seq: number;
}

const counterSchema = new Schema<ICounter>(
  { _id: { type: String, required: true }, seq: { type: Number, default: 0 } },
  { versionKey: false },
);

export const Counter = model<ICounter>('Counter', counterSchema);

export async function nextSequence(key: string): Promise<number> {
  const counter = await Counter.findOneAndUpdate(
    { _id: key },
    { $inc: { seq: 1 } },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
  );
  return counter.seq;
}

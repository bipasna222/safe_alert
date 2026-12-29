import type { Harness, TestUser } from './harness.js';
import { square } from './factories.js';

export const polygon = (lng = 85.32, lat = 27.7, half = 0.02) => square(lng, lat, half);
export const inHours = (hours: number) => new Date(Date.now() + hours * 3600_000).toISOString();

/** Draws a zone as `drafter`, submits it, and has `approver` approve it — through the real API. */
export async function approvedZone(
  h: Harness,
  drafter: TestUser,
  approver: TestUser,
  overrides: Record<string, unknown> = {},
) {
  const created = await h
    .as(drafter)
    .post('/gov/zones', {
      title: 'Bagmati flood zone',
      hazardType: 'flood',
      severity: 'high',
      geometry: polygon(),
      ...overrides,
    });
  if (created.status !== 201)
    throw new Error(`zone create failed: ${JSON.stringify(created.body)}`);
  const id = created.body.data.id as string;
  const submitted = await h
    .as(drafter)
    .post(`/gov/zones/${id}/submit`, { validUntil: inHours(48) });
  if (submitted.status !== 200)
    throw new Error(`zone submit failed: ${JSON.stringify(submitted.body)}`);
  const approved = await h.as(approver).post(`/gov/zones/${id}/approve`, {});
  if (approved.status !== 200)
    throw new Error(`zone approve failed: ${JSON.stringify(approved.body)}`);
  return id;
}

export const shareLocation = (h: Harness, citizen: TestUser, lng: number, lat: number) =>
  h.as(citizen).put('/me/location', { longitude: lng, latitude: lat, accuracyMeters: 20 });

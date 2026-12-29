import type { Types } from 'mongoose';
import { describe, expect, it } from 'vitest';
import { notifyUser } from '../../src/modules/notifications/notifications.service.js';
import { NotificationModel } from '../../src/modules/notifications/notification.model.js';
import { createHarness } from '../helpers/harness.js';
import { newId } from '../helpers/factories.js';
import { useTestDatabase } from '../helpers/testDatabase.js';

useTestDatabase();
const h = createHarness();

const notify = (user: { _id: Types.ObjectId }, n: number) =>
  notifyUser({
    user: user._id,
    type: 'report_status',
    title: `Update ${n}`,
    body: `Body ${n}`,
    related: { model: 'DisasterReport', id: newId() },
  });

describe('notifications API', () => {
  it('lists only my notifications, newest first, with cursor pagination', async () => {
    const me = await h.signUp('citizen');
    const other = await h.signUp('citizen');
    for (let i = 1; i <= 5; i++) await notify(me, i);
    await notify(other, 99);

    const first = await h.as(me).get('/notifications?limit=2');
    expect(first.status).toBe(200);
    expect(first.body.data.map((n: { title: string }) => n.title)).toEqual([
      'Update 5',
      'Update 4',
    ]);
    expect(first.body.meta).toMatchObject({ limit: 2, count: 2, hasMore: true });
    const second = await h
      .as(me)
      .get(`/notifications?limit=2&cursor=${first.body.meta.nextCursor}`);
    expect(second.body.data.map((n: { title: string }) => n.title)).toEqual([
      'Update 3',
      'Update 2',
    ]);
    expect(JSON.stringify(first.body) + JSON.stringify(second.body)).not.toContain('Update 99');
  });

  it('filters unread, counts, and marks read', async () => {
    const me = await h.signUp('citizen');
    for (let i = 1; i <= 3; i++) await notify(me, i);
    expect((await h.as(me).get('/notifications/unread-count')).body.data).toEqual({ unread: 3 });

    const list = await h.as(me).get('/notifications');
    const target = list.body.data[0].id as string;
    const read = await h.as(me).post(`/notifications/${target}/read`);
    expect(read.status).toBe(200);
    expect(read.body.data.readAt).toBeTruthy();

    expect((await h.as(me).get('/notifications?unread=true')).body.data).toHaveLength(2);
    expect((await h.as(me).get('/notifications?unread=false')).body.data).toHaveLength(1);
    expect((await h.as(me).post('/notifications/read-all')).body.data).toEqual({ marked: 2 });
    expect((await h.as(me).get('/notifications/unread-count')).body.data).toEqual({ unread: 0 });
  });

  it('answers 404 for another person’s notification and does not mark it read', async () => {
    const me = await h.signUp('citizen');
    const other = await h.signUp('citizen');
    await notify(other, 1);
    const theirs = await NotificationModel.findOne({ user: other._id });
    const res = await h.as(me).post(`/notifications/${String(theirs!._id)}/read`);
    expect(res.status).toBe(404);
    expect((await NotificationModel.findById(theirs!._id))?.readAt).toBeUndefined();
  });

  it('rejects malformed ids and bad filters', async () => {
    const me = await h.signUp('citizen');
    expect((await h.as(me).post('/notifications/not-an-id/read')).status).toBe(400);
    expect((await h.as(me).get('/notifications?type=spam')).status).toBe(400);
    expect((await h.as(me).get('/notifications?limit=0')).status).toBe(400);
  });

  it('never exposes delivery internals', async () => {
    const me = await h.signUp('citizen');
    await notify(me, 1);
    const body = JSON.stringify((await h.as(me).get('/notifications')).body);
    expect(body).not.toMatch(/dedupeKey|attempts|lastError|channel|device|user"/);
  });
});

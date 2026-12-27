import { z } from "zod";
import { uuidSchema } from "./catalogue";

const emptyAsUndefined = (value: unknown) => (value === "" || value === null ? undefined : value);

export const notificationSettingsSchema = z
  .object({
    in_app: z.boolean(),
    email_digest: z.enum(["off", "daily", "weekly"]),
  })
  .strict();

export const markReadSchema = z
  .object({ ids: z.array(uuidSchema).min(1).max(500).optional() })
  .strict();

export const notificationsQuerySchema = z
  .object({
    before: z.preprocess(emptyAsUndefined, z.iso.datetime({ offset: true }).optional()),
    unread: z.preprocess(emptyAsUndefined, z.enum(["1", "true"]).optional()),
    limit: z.preprocess(emptyAsUndefined, z.coerce.number().int().min(1).max(100).default(30)),
  })
  .strict();

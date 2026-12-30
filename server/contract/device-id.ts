import { z } from 'zod'

/** The random id a browser gives itself. It is a claim: anyone who knows an id can send it. */
export const DeviceIdSchema = z
  .string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i)
  .toLowerCase()

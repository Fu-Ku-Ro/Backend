import { z } from 'zod';

const YEAR_MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export const summaryYearMonthParamsSchema = z.strictObject({
  yearMonth: z.string().regex(YEAR_MONTH_RE, 'yearMonth must be YYYY-MM')
});

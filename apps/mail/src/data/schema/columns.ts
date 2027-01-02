import { customType } from "drizzle-orm/sqlite-core";

/** Text compared without case (`COLLATE NOCASE`), which Drizzle has no option for. */
export const textNoCase = customType<{ data: string; driverData: string }>({ dataType: () => "text COLLATE NOCASE" });

import type { IncomingMessage, ServerResponse } from 'node:http';

export function createAttendanceFileHandler(
  rootDir: string
): (req: IncomingMessage, res: ServerResponse) => Promise<void>;


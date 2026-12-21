import type { NestExpressApplication } from '@nestjs/platform-express';
import type { NextFunction, Request, Response } from 'express';
import { uploadsDir } from './image-upload.config';

/** Serves public uploads at /api/uploads/ and keeps the internal folder unreachable there. */
export function serveUploads(app: NestExpressApplication) {
  // RestroFlow: internal files live in UPLOADS_DIR/.private and are served
  // only by the authenticated /api/v1/internal-files endpoint. The static
  // server below never serves dot paths (dotfiles: 'ignore', checked after
  // it normalizes "..", so ".../x/../.private/f" is refused too); this guard
  // refuses any request whose decoded path mentions the folder, as a second
  // line of defence.
  app.use('/api/uploads', (req: Request, res: Response, next: NextFunction) => {
    let path = req.path;
    try {
      path = decodeURIComponent(path);
    } catch {
      res.status(400).end();
      return;
    }
    if (/(^|[\\/])\.private([\\/]|$)/i.test(path)) {
      res.status(404).end();
      return;
    }
    next();
  });
  app.useStaticAssets(uploadsDir(), {
    prefix: '/api/uploads/',
    dotfiles: 'ignore',
  });
}

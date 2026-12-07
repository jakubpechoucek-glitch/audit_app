import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBody, ApiConsumes, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { ATTACHMENT_LINK_TYPES, attachmentMeta, z } from '@audit/contracts';
import { AuthUser, CurrentUser, RequirePermissions } from '../auth/auth.types';
import { badRequest } from '../common/errors';
import { ZQuery } from '../common/zod';
import { AttachmentsService } from './attachments.service';

const uuid = new ParseUUIDPipe();
const upload = FileInterceptor('file', { limits: { fileSize: 100 * 1024 * 1024, files: 1 } }); // hard cap; the configured limit is enforced in the service
const doc = {
  schema: {
    type: 'object',
    properties: {
      file: { type: 'string', format: 'binary' },
      linkedType: { type: 'string' },
      linkedId: { type: 'string' },
      classification: { type: 'string' },
      retentionCategory: { type: 'string' },
      note: { type: 'string' },
    },
  },
};
const listQuery = z.object({ linkedType: z.enum(ATTACHMENT_LINK_TYPES), linkedId: z.string().uuid() });
const dlQuery = z.object({
  v: z.coerce.number().int().min(1),
  exp: z.coerce.number().int(),
  sig: z.string().min(10).max(100),
});
const removeBody = z.object({ reason: z.string().min(3).max(500) });

@ApiTags('attachments')
@Controller('attachments')
export class AttachmentsController {
  constructor(@Inject(AttachmentsService) private readonly svc: AttachmentsService) {}
  @Get() @RequirePermissions('attachment.view') list(@ZQuery(listQuery) q: any, @CurrentUser() u: AuthUser) {
    return this.svc.list(u, q.linkedType, q.linkedId);
  }
  @Post()
  @RequirePermissions('attachment.upload')
  @UseInterceptors(upload)
  @ApiConsumes('multipart/form-data')
  @ApiBody(doc)
  create(@UploadedFile() file: any, @Body() body: Record<string, unknown>, @CurrentUser() u: AuthUser) {
    if (!file) throw badRequest('FILE_REQUIRED', 'Upload a file in the "file" field');
    const meta = attachmentMeta.safeParse(body);
    if (!meta.success)
      throw badRequest('VALIDATION_FAILED', 'Invalid attachment metadata', meta.error.issues);
    return this.svc.upload(u, file, meta.data);
  }
  @Post(':id/versions')
  @RequirePermissions('attachment.upload')
  @UseInterceptors(upload)
  @ApiConsumes('multipart/form-data')
  @ApiBody(doc)
  version(@Param('id', uuid) id: string, @UploadedFile() file: any, @CurrentUser() u: AuthUser) {
    if (!file) throw badRequest('FILE_REQUIRED', 'Upload a file in the "file" field');
    return this.svc.newVersion(u, id, file);
  }
  @Get(':id/versions') @RequirePermissions('attachment.view') versions(
    @Param('id', uuid) id: string,
    @CurrentUser() u: AuthUser,
  ) {
    return this.svc.versions(u, id);
  }
  @Post(':id/download-url') @HttpCode(200) @RequirePermissions('attachment.view') url(
    @Param('id', uuid) id: string,
    @CurrentUser() u: AuthUser,
  ) {
    return this.svc.downloadUrl(u, id);
  }
  @Get(':id/download')
  @Header('Cache-Control', 'no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  @RequirePermissions('attachment.view')
  async download(
    @Param('id', uuid) id: string,
    @ZQuery(dlQuery) q: any,
    @CurrentUser() u: AuthUser,
    @Res() res: Response,
  ) {
    const f = await this.svc.download(u, id, q);
    res.setHeader('Content-Type', f.mime);
    res.setHeader('Content-Disposition', `attachment; filename="${f.filename.replace(/"/g, '')}"`);
    res.send(f.buffer);
  }
  @Delete(':id')
  @HttpCode(200)
  @RequirePermissions('attachment.upload')
  remove(@Param('id', uuid) id: string, @Body() b: unknown, @CurrentUser() u: AuthUser) {
    const p = removeBody.safeParse(b);
    if (!p.success) throw badRequest('VALIDATION_FAILED', 'A reason is required', p.error.issues);
    return this.svc.remove(u, id, p.data.reason);
  }
}

import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBody, ApiConsumes, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { archiveInput, entityInput, entityListQuery, entityUpdate, z } from '@audit/contracts';
import { AuthUser, CurrentUser, RequirePermissions } from '../auth/auth.types';
import { badRequest, forbidden } from '../common/errors';
import { ZBody, ZQuery } from '../common/zod';
import { DbService } from '../db/db.service';
import { EntityImportService } from './entity-import.service';
import { EntitiesService } from './entities.service';

const exportQuery = entityListQuery
  .omit({ page: true, pageSize: true })
  .extend({ format: z.enum(['csv', 'xlsx']).default('xlsx') });
const deptInput = z.object({
  code: z.string().regex(/^[A-Z0-9_-]{2,40}$/),
  name: z.string().trim().min(2).max(200),
  kind: z.enum(['BUSINESS_UNIT', 'DEPARTMENT', 'FUNCTION']).default('DEPARTMENT'),
});
const upload = FileInterceptor('file', { limits: { fileSize: 5 * 1024 * 1024, files: 1 } });
const uploadDoc = { schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } } } };

@ApiTags('audit-universe')
@Controller()
export class UniverseController {
  constructor(
    @Inject(EntitiesService) private readonly entities: EntitiesService,
    @Inject(EntityImportService) private readonly importer: EntityImportService,
    @Inject(DbService) private readonly db: DbService,
  ) {}

  @RequirePermissions()
  @Get('entities')
  list(@ZQuery(entityListQuery) q: any, @CurrentUser() u: AuthUser) {
    return this.guardView(u) ?? this.entities.list(u, q);
  }

  @Get('entities/export')
  @Header('Cache-Control', 'no-store')
  @RequirePermissions('universe.export')
  async export(@ZQuery(exportQuery) q: any, @CurrentUser() u: AuthUser, @Res() res: Response) {
    const f = await this.importer.export(u, { ...q, page: 1, pageSize: 10000 }, q.format);
    res.setHeader('Content-Type', f.mime);
    res.setHeader('Content-Disposition', `attachment; filename="audit-universe.${f.ext}"`);
    res.send(f.buffer);
  }

  @Post('entities/import/preview')
  @RequirePermissions('universe.import')
  @UseInterceptors(upload)
  @ApiConsumes('multipart/form-data')
  @ApiBody(uploadDoc)
  @HttpCode(200)
  preview(
    @UploadedFile() file: { buffer: Buffer; originalname: string } | undefined,
    @CurrentUser() u: AuthUser,
  ) {
    if (!file) throw badRequest('FILE_REQUIRED', 'Upload a .xlsx or .csv file in the "file" field');
    return this.importer.preview(u, file);
  }
  @Post('entities/import/:jobId/commit')
  @RequirePermissions('universe.import')
  @HttpCode(200)
  commit(@Param('jobId', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser) {
    return this.importer.commit(u, id);
  }

  @Get('entities/import/:jobId/errors.csv')
  @RequirePermissions('universe.import')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  errors(@Param('jobId', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser) {
    return this.importer.errorReportCsv(u, id);
  }

  @Post('entities')
  @RequirePermissions('universe.manage')
  create(
    @ZBody(entityInput.extend({ allowDuplicate: z.boolean().optional() })) body: any,
    @CurrentUser() u: AuthUser,
  ) {
    const { allowDuplicate, ...input } = body;
    return this.entities.create(u, input, { allowDuplicate });
  }

  @Get('entities/:id')
  @RequirePermissions()
  get(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    return this.guardView(u) ?? this.entities.get(u, id);
  }

  @Patch('entities/:id')
  @RequirePermissions('universe.manage')
  update(@Param('id') id: string, @ZBody(entityUpdate) body: any, @CurrentUser() u: AuthUser) {
    return this.entities.update(u, id, body);
  }

  @Post('entities/:id/archive')
  @RequirePermissions('universe.manage')
  @HttpCode(200)
  archive(@Param('id') id: string, @ZBody(archiveInput) body: any, @CurrentUser() u: AuthUser) {
    return this.entities.archive(u, id, body);
  }

  @Get('entities/:id/versions')
  @RequirePermissions()
  versions(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    return this.guardView(u) ?? this.entities.versions(u, id);
  }

  @Get('departments')
  @RequirePermissions()
  departments() {
    return this.entities.departments();
  }

  @Post('departments')
  @RequirePermissions('universe.manage')
  async createDepartment(@ZBody(deptInput) b: any) {
    return this.db.one(
      'INSERT INTO departments (code, name, kind) VALUES ($1,$2,$3) RETURNING id, code, name, kind',
      [b.code, b.name, b.kind],
    );
  }

  /** Users with any universe view permission see the registry (rows are then filtered per resource). */
  private guardView(u: AuthUser): never | undefined {
    if (!u.permissions.has('universe.view.all') && !u.permissions.has('universe.view.own')) {
      throw forbidden();
    }
    return undefined;
  }
}

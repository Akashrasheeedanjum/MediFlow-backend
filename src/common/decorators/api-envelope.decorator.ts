import { applyDecorators, HttpCode, type Type } from '@nestjs/common';
import { ApiDefaultResponse, ApiExtraModels, ApiResponse, getSchemaPath } from '@nestjs/swagger';
import { ErrorResponseDto, MetaDto, PaginatedMetaDto } from '../dto/envelope.dto';

type Shape = 'object' | 'array' | 'page';

/** Sets the status code and documents the standard success and error envelopes. */
export function ApiEnvelope(model: Type, shape: Shape = 'object', status = 200) {
  const ref = { $ref: getSchemaPath(model) };
  return applyDecorators(
    HttpCode(status),
    ApiExtraModels(model, MetaDto, PaginatedMetaDto, ErrorResponseDto),
    ApiResponse({
      status,
      schema: {
        type: 'object',
        required: ['success', 'data', 'meta'],
        properties: {
          success: { type: 'boolean', enum: [true] },
          data: shape === 'object' ? ref : { type: 'array', items: ref },
          meta: { $ref: getSchemaPath(shape === 'page' ? PaginatedMetaDto : MetaDto) },
        },
      },
    }),
    ApiDefaultResponse({ schema: { $ref: getSchemaPath(ErrorResponseDto) } }),
  );
}

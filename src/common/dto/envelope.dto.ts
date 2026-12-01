import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class MetaDto {
  @ApiProperty() requestId: string;
  @ApiProperty({ format: 'date-time' }) timestamp: string;
}

export class PaginationDto {
  @ApiProperty() page: number;
  @ApiProperty() limit: number;
  @ApiProperty() total: number;
  @ApiProperty() totalPages: number;
}

export class PaginatedMetaDto extends MetaDto {
  @ApiProperty({ type: PaginationDto }) pagination: PaginationDto;
}

export class FieldErrorDto {
  @ApiProperty() field: string;
  @ApiProperty({ type: [String] }) messages: string[];
}

export class ErrorBodyDto {
  @ApiProperty({ example: 'VALIDATION_FAILED' }) code: string;
  @ApiProperty() message: string;
  @ApiPropertyOptional({ type: [FieldErrorDto] }) details?: FieldErrorDto[];
}

export class ErrorResponseDto {
  @ApiProperty({ enum: [false] }) success: false;
  @ApiProperty({ type: ErrorBodyDto }) error: ErrorBodyDto;
  @ApiProperty({ type: MetaDto }) meta: MetaDto;
}

export class StatusDto {
  @ApiProperty({ example: 'ok' }) status: string;
}

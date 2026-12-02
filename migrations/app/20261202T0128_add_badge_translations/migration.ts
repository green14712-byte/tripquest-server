#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/2d26b1802868b0d0e7ba7d0a95fa598d777b8993f4fcd821671284275bbfe9ae/contract';
import endContract from '../../snapshots/2d26b1802868b0d0e7ba7d0a95fa598d777b8993f4fcd821671284275bbfe9ae/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/dfe4dee86017e64e28394109b14f8377b7f222c4ba09b7ca154546455dbebda2/contract';
import startContract from '../../snapshots/dfe4dee86017e64e28394109b14f8377b7f222c4ba09b7ca154546455dbebda2/contract.json' with { type: 'json' };
import {
  Migration,
  MigrationCLI,
  checkExpression,
  col,
  fn,
  primaryKey,
} from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'badge_version_translations',
        columns: [
          col('badgeVersionId', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('createdAt', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-string@1' },
          }),
          col('description', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('descriptionSource', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('descriptionSourceHash', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'SERIAL', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('locale', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('name', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('nameSource', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('nameSourceHash', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('updatedAt', 'timestamptz', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-string@1' },
          }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'badge_version_translations_descriptionSource_check_2a0a8cb2',
            `"descriptionSource" IN ('MANUAL', 'AUTO')`,
          ),
          checkExpression(
            'badge_version_translations_locale_check_a7dea4a8',
            `"locale" IN ('EN', 'JA', 'ZH_CN')`,
          ),
          checkExpression(
            'badge_version_translations_nameSource_check_4cdafabb',
            `"nameSource" IN ('MANUAL', 'AUTO')`,
          ),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'challenge_badge_translations',
        columns: [
          col('challengeId', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('createdAt', 'timestamptz', {
            notNull: true,
            default: fn('now()'),
            codecRef: { codecId: 'pg/timestamptz-string@1' },
          }),
          col('description', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('descriptionSource', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('descriptionSourceHash', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'SERIAL', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('locale', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('name', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('nameSource', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('nameSourceHash', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('updatedAt', 'timestamptz', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-string@1' },
          }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'challenge_badge_translations_descriptionSource_check_2a0a8cb2',
            `"descriptionSource" IN ('MANUAL', 'AUTO')`,
          ),
          checkExpression(
            'challenge_badge_translations_locale_check_a7dea4a8',
            `"locale" IN ('EN', 'JA', 'ZH_CN')`,
          ),
          checkExpression(
            'challenge_badge_translations_nameSource_check_4cdafabb',
            `"nameSource" IN ('MANUAL', 'AUTO')`,
          ),
        ],
      }),
      this.addUnique({
        schema: 'public',
        table: 'badge_version_translations',
        constraint: 'badge_version_translations_badgeVersionId_locale_key',
        columns: ['badgeVersionId', 'locale'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'challenge_badge_translations',
        constraint: 'challenge_badge_translations_challengeId_locale_key',
        columns: ['challengeId', 'locale'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'badge_version_translations',
        index: 'badge_version_translations_badgeVersionId_idx_84875d7a',
        columns: ['badgeVersionId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'challenge_badge_translations',
        index: 'challenge_badge_translations_challengeId_idx_73b8115d',
        columns: ['challengeId'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'badge_version_translations',
        foreignKey: {
          name: 'badge_version_translations_badgeVersionId_fkey',
          columns: ['badgeVersionId'],
          references: { schema: 'public', table: 'badge_versions', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'challenge_badge_translations',
        foreignKey: {
          name: 'challenge_badge_translations_challengeId_fkey',
          columns: ['challengeId'],
          references: { schema: 'public', table: 'challenges', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);

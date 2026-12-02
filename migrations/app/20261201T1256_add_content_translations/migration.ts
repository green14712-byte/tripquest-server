#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/0a863a264fc5671fe881bac257b166f4bd87c212e3d2423090372dcbcdc02c74/contract';
import startContract from '../../snapshots/0a863a264fc5671fe881bac257b166f4bd87c212e3d2423090372dcbcdc02c74/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/dfe4dee86017e64e28394109b14f8377b7f222c4ba09b7ca154546455dbebda2/contract';
import endContract from '../../snapshots/dfe4dee86017e64e28394109b14f8377b7f222c4ba09b7ca154546455dbebda2/contract.json' with { type: 'json' };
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
        table: 'challenge_translations',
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
          col('region', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('regionSource', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('regionSourceHash', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('title', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('titleSource', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('titleSourceHash', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('updatedAt', 'timestamptz', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-string@1' },
          }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'challenge_translations_descriptionSource_check_2a0a8cb2',
            `"descriptionSource" IN ('MANUAL', 'AUTO')`,
          ),
          checkExpression(
            'challenge_translations_locale_check_a7dea4a8',
            `"locale" IN ('EN', 'JA', 'ZH_CN')`,
          ),
          checkExpression(
            'challenge_translations_regionSource_check_e8f30c2f',
            `"regionSource" IN ('MANUAL', 'AUTO')`,
          ),
          checkExpression(
            'challenge_translations_titleSource_check_b6f3106d',
            `"titleSource" IN ('MANUAL', 'AUTO')`,
          ),
        ],
      }),
      this.createTable({
        schema: 'public',
        table: 'mission_translations',
        columns: [
          col('address', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('addressSource', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('addressSourceHash', 'text', { codecRef: { codecId: 'pg/text@1' } }),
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
          col('missionId', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('qrLocationNote', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('qrLocationNoteSource', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('qrLocationNoteSourceHash', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('title', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('titleSource', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('titleSourceHash', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('updatedAt', 'timestamptz', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-string@1' },
          }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'mission_translations_addressSource_check_e272aca5',
            `"addressSource" IN ('MANUAL', 'AUTO')`,
          ),
          checkExpression(
            'mission_translations_descriptionSource_check_2a0a8cb2',
            `"descriptionSource" IN ('MANUAL', 'AUTO')`,
          ),
          checkExpression(
            'mission_translations_locale_check_a7dea4a8',
            `"locale" IN ('EN', 'JA', 'ZH_CN')`,
          ),
          checkExpression(
            'mission_translations_qrLocationNoteSource_check_6eb785eb',
            `"qrLocationNoteSource" IN ('MANUAL', 'AUTO')`,
          ),
          checkExpression(
            'mission_translations_titleSource_check_b6f3106d',
            `"titleSource" IN ('MANUAL', 'AUTO')`,
          ),
        ],
      }),
      this.addUnique({
        schema: 'public',
        table: 'challenge_translations',
        constraint: 'challenge_translations_challengeId_locale_key',
        columns: ['challengeId', 'locale'],
      }),
      this.addUnique({
        schema: 'public',
        table: 'mission_translations',
        constraint: 'mission_translations_missionId_locale_key',
        columns: ['missionId', 'locale'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'challenge_translations',
        index: 'challenge_translations_challengeId_idx_73b8115d',
        columns: ['challengeId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'mission_translations',
        index: 'mission_translations_missionId_idx_25ef2118',
        columns: ['missionId'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'challenge_translations',
        foreignKey: {
          name: 'challenge_translations_challengeId_fkey',
          columns: ['challengeId'],
          references: { schema: 'public', table: 'challenges', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'mission_translations',
        foreignKey: {
          name: 'mission_translations_missionId_fkey',
          columns: ['missionId'],
          references: { schema: 'public', table: 'missions', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);

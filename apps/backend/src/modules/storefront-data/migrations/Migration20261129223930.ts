import { Migration } from "@medusajs/framework/mikro-orm/migrations";

export class Migration20261129223930 extends Migration {

  override async up(): Promise<void> {
    this.addSql(`alter table if exists "storefront_data" drop constraint if exists "storefront_data_key_unique";`);
    this.addSql(`create table if not exists "storefront_data" ("id" text not null, "key" text not null, "value" jsonb not null, "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null, constraint "storefront_data_pkey" primary key ("id"));`);
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_storefront_data_deleted_at" ON "storefront_data" ("deleted_at") WHERE deleted_at IS NULL;`);
    this.addSql(`CREATE UNIQUE INDEX IF NOT EXISTS "IDX_storefront_data_key_unique" ON "storefront_data" ("key") WHERE deleted_at IS NULL;`);
  }

  override async down(): Promise<void> {
    this.addSql(`drop table if exists "storefront_data" cascade;`);
  }

}

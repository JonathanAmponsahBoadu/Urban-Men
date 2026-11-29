import { model } from "@medusajs/framework/utils";

const StorefrontData = model
  .define("storefront_data", {
    id: model.id({ prefix: "sfd" }).primaryKey(),
    key: model.text(),
    value: model.json(),
  })
  .indexes([{ on: ["key"], unique: true }]);

export default StorefrontData;

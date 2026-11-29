import { Module } from "@medusajs/framework/utils";
import StorefrontDataModuleService from "./service";

export const STOREFRONT_DATA_MODULE = "storefrontData";

export default Module(STOREFRONT_DATA_MODULE, {
  service: StorefrontDataModuleService,
});

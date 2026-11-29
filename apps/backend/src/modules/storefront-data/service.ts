import { MedusaService } from "@medusajs/framework/utils";
import StorefrontData from "./models/storefront-data";

class StorefrontDataModuleService extends MedusaService({ StorefrontData }) {}

export default StorefrontDataModuleService;

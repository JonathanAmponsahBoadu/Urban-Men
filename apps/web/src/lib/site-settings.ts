export type SiteSettings = {
  announcementEnabled: boolean;
  announcementText: string;
  announcementLink: string;
  facebookUrl: string;
  email: string;
  address: string;
  hours: string;
  returnWindowDays: number;
  heroSlugs: string[];
  policiesDraft: boolean;
  preorderDepositPercent: number;
  lowStockThreshold: number;
};

export const defaultSettings: SiteSettings = {
  announcementEnabled: false,
  announcementText: "",
  announcementLink: "",
  facebookUrl: "",
  email: "",
  address: "",
  hours: "",
  returnWindowDays: 7,
  heroSlugs: ["deep-pink-kente-shirt", "white-adinkra-shirt", "emerald-green-accent-shirt", "cream-luxe-shirt"],
  policiesDraft: true,
  preorderDepositPercent: 50,
  lowStockThreshold: 3,
};

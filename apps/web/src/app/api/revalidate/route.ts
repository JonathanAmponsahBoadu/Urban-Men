import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";

export async function POST() {
  revalidatePath("/", "layout");
  revalidatePath("/shop", "page");
  revalidatePath("/shop/[slug]", "page");
  return NextResponse.json({ revalidated: true });
}

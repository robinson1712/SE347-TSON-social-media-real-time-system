import type { Metadata } from "next";
import { AssistantPage } from "@/components/assistant/assistant-page";

export const metadata: Metadata = { title: "Trợ lý AI · VibeSocial" };

export default function AssistantRoute() {
  return <AssistantPage />;
}

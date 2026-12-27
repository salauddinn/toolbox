import { redirect } from "next/navigation";
import { isDemoOnly } from "@/server/demo-mode";
import { AssessmentApp } from "../components/assessment-app";

export default function WorkConsolePage() {
  if (isDemoOnly()) redirect("/demo");
  return <AssessmentApp />;
}

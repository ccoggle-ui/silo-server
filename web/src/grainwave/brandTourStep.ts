import type { OnboardingStep } from "@/api/v2/onboarding";

const BRAND_NAME = "Grainwave";

/**
 * The server writes the tour and names itself Silo. The apps step keeps that
 * name because its links install Silo's own apps.
 */
export function brandTourStep(step: OnboardingStep): OnboardingStep {
  if (step.id === "apps") return step;
  const rename = (text: string | undefined) => text?.replace(/\bSilo\b/g, BRAND_NAME);
  return { ...step, title: rename(step.title), body: rename(step.body) };
}

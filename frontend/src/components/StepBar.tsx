import { Check } from "lucide-react";

export interface StepItem {
  label: string;
  hint?: string;
}

interface StepBarProps {
  steps: StepItem[];
  currentStep: number; // 0-indexed; steps < currentStep are completed, === currentStep is active
  failed?: boolean;
}

export function StepBar({ steps, currentStep, failed = false }: StepBarProps) {
  return (
    <div className="card-ledger p-4 mb-6">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {steps.map((step, idx) => {
          const isDone = idx < currentStep;
          const isActive = idx === currentStep;
          return (
            <div key={step.label} className="flex items-start gap-2.5">
              <div
                className={`h-6 w-6 shrink-0 flex items-center justify-center font-mono text-[11px] border ${
                  isDone
                    ? "bg-[#09090B] text-white border-[#09090B]"
                    : isActive
                    ? failed
                      ? "bg-white text-[#09090B] border-2 border-[#09090B] font-bold"
                      : "bg-[#09090B] text-white border-[#09090B] font-bold"
                    : "bg-[#F8F8F9] text-[#A1A1AA] border-[#E4E4E7]"
                }`}
              >
                {isDone ? <Check className="h-3.5 w-3.5" /> : idx + 1}
              </div>
              <div className="min-w-0">
                <div
                  className={`text-xs font-medium leading-tight ${
                    isDone || isActive ? "text-[#09090B]" : "text-[#A1A1AA]"
                  }`}
                >
                  {step.label}
                </div>
                {step.hint && (
                  <div className="text-[11px] text-[#71717A] leading-tight mt-0.5">
                    {step.hint}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

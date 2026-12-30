import type { LucideIcon } from "lucide-react";
import { cn } from "./ui/utils";

interface StatCardProps {
  title: string;
  value: string | number;
  icon: LucideIcon;
  trend?: string;
}

export function StatCard({
  title,
  value,
  icon: Icon,
  trend,
}: StatCardProps) {
  return (
    <div
      className={cn(
        "rounded-xl p-6 transition-shadow",
        "h-full bg-card border border-border shadow-sm hover:shadow-md",
      )}
    >
      <div className="flex items-start justify-between">
        <div className="min-w-0 flex-1">
          <p className="text-muted-foreground text-sm mb-1">{title}</p>
          <h3 className="mb-2 break-words text-2xl font-semibold">{value}</h3>
          {trend && (
            <p className="text-sm text-muted-foreground">
              {trend}
            </p>
          )}
        </div>
        <div className="w-12 h-12 rounded-lg bg-primary/10 flex items-center justify-center">
          <Icon className="w-6 h-6 text-primary" />
        </div>
      </div>
    </div>
  );
}

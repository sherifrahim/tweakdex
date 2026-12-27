import { BadgeCheck, FileQuestion, GitBranch } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { rightsPresentation } from "@/lib/rights";
import type { RightsStatus } from "@/types/database";

const icons = { open: GitBranch, authorized: BadgeCheck, unverified: FileQuestion } as const;

export function RightsBadge({ status, full = false }: { status: RightsStatus; full?: boolean }) {
  const p = rightsPresentation[status];
  const Icon = icons[p.tone];
  return (
    <Badge tone={p.tone} title={p.description}>
      <Icon aria-hidden />
      {full ? p.label : p.short}
    </Badge>
  );
}

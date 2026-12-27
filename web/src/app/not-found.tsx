import Link from "next/link";
import { EmptyState } from "@/components/catalogue/empty-state";
import { Button } from "@/components/ui/button";

export default function NotFound() {
  return (
    <EmptyState title="Not found" action={<Button asChild><Link href="/apps">Back to the catalogue</Link></Button>}>
      That page does not exist or is not public.
    </EmptyState>
  );
}

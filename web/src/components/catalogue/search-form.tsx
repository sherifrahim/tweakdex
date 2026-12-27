import { Search } from "lucide-react";
import type { CategoryRow, RightsStatus } from "@/types/database";
import { rightsPresentation } from "@/lib/rights";

type Props = {
  q?: string | undefined;
  category?: string | undefined;
  rights?: RightsStatus | undefined;
  categories: Pick<CategoryRow, "slug" | "name">[];
};

/** Plain GET form: works without JavaScript and keeps every search shareable as a URL. */
export function SearchForm({ q, category, rights, categories }: Props) {
  const selectClass =
    "h-11 rounded-xl border bg-surface px-3 text-base text-foreground focus:border-accent/60 focus:outline-none";
  return (
    <form action="/apps" method="get" role="search" className="flex flex-col gap-2 sm:flex-row">
      <label className="relative flex-1">
        <span className="sr-only">Search apps</span>
        <Search className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-subtle" aria-hidden />
        <input
          type="search"
          name="q"
          defaultValue={q}
          maxLength={100}
          placeholder="Search by name, developer or bundle ID"
          autoComplete="off"
          enterKeyHint="search"
          className="h-11 w-full rounded-xl border bg-surface pr-4 pl-11 text-base placeholder:text-subtle focus:border-accent/60 focus:outline-none"
        />
      </label>
      <div className="flex gap-2">
        <label className="flex-1 sm:flex-none">
          <span className="sr-only">Category</span>
          <select name="category" defaultValue={category ?? ""} className={selectClass + " w-full"}>
            <option value="">All categories</option>
            {categories.map((c) => (
              <option key={c.slug} value={c.slug}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex-1 sm:flex-none">
          <span className="sr-only">Rights</span>
          <select name="rights" defaultValue={rights ?? ""} className={selectClass + " w-full"}>
            <option value="">Any rights</option>
            {(Object.keys(rightsPresentation) as RightsStatus[]).map((key) => (
              <option key={key} value={key}>
                {rightsPresentation[key].label}
              </option>
            ))}
          </select>
        </label>
        <button
          type="submit"
          className="h-11 rounded-xl bg-accent px-5 font-medium text-accent-foreground hover:bg-accent-strong"
        >
          Search
        </button>
      </div>
    </form>
  );
}

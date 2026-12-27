import { deleteCategoryAction, saveCategoryAction } from "@/app/admin/actions";
import { ActionForm, SubmitButton } from "@/components/admin/action-form";
import { Field, TextInput } from "@/components/admin/fields";
import { PageHeader, Panel } from "@/components/admin/ui";
import { requireStaffPage } from "@/lib/auth";
import { listCategories } from "@/lib/catalogue/queries";

export const metadata = { title: "Categories" };

export default async function CategoriesAdminPage() {
  const { supabase, role } = await requireStaffPage("moderator", "/admin/categories");
  const categories = await listCategories(supabase);
  return (
    <div className="space-y-5">
      <PageHeader title="Categories" description="Moderators add and edit. Only admins delete, which also removes the category from every app." />
      <Panel title="Add a category">
        <ActionForm action={saveCategoryAction}>
          <div className="grid gap-3 sm:grid-cols-[1fr_1fr_120px]">
            <Field label="Name"><TextInput name="name" required maxLength={64} /></Field>
            <Field label="Slug" hint="Lowercase words joined by hyphens"><TextInput name="slug" required pattern="[a-z0-9]+(-[a-z0-9]+)*" /></Field>
            <Field label="Order"><TextInput name="sort_order" type="number" defaultValue="100" /></Field>
          </div>
          <Field label="Description"><TextInput name="description" maxLength={500} /></Field>
          <SubmitButton>Add category</SubmitButton>
        </ActionForm>
      </Panel>
      <div className="space-y-3">
        {categories.map((c) => (
          <Panel key={c.id}>
            <ActionForm action={saveCategoryAction} hidden={{ id: c.id }}>
              <div className="grid gap-3 sm:grid-cols-[1fr_1fr_120px]">
                <Field label="Name"><TextInput name="name" defaultValue={c.name} required maxLength={64} /></Field>
                <Field label="Slug"><TextInput name="slug" defaultValue={c.slug} required pattern="[a-z0-9]+(-[a-z0-9]+)*" /></Field>
                <Field label="Order"><TextInput name="sort_order" type="number" defaultValue={String(c.sort_order)} /></Field>
              </div>
              <Field label="Description"><TextInput name="description" defaultValue={c.description ?? ""} maxLength={500} /></Field>
              <SubmitButton size="sm" variant="secondary">Save</SubmitButton>
            </ActionForm>
            {role === "admin" ? (
              <ActionForm action={deleteCategoryAction} hidden={{ id: c.id }} className="mt-2">
                <SubmitButton size="sm" variant="ghost" className="text-danger">Delete {c.name}</SubmitButton>
              </ActionForm>
            ) : null}
          </Panel>
        ))}
      </div>
    </div>
  );
}

import { type ReactNode, useState } from "react";
import { Link } from "react-router";
import { call, type MenuToEdit } from "../api";
import { useAct, useLive } from "../live";
import { Button, Choice, Loading, PageHead } from "../ui";
import { t } from "../words";

function Tool({ title, children }: { title: string; children: (menu: MenuToEdit) => ReactNode }) {
  const { data, error } = useLive<MenuToEdit>("menu/edit");
  return (
    <>
      <PageHead title={title}>
        <Link to="/menu" className="text-primary underline">
          {t("Back to the menu")}
        </Link>
      </PageHead>
      {data ? children(data) : <Loading error={error} />}
    </>
  );
}

/* ---------------------------------------------------------------- many photos at once */

const plain = (text: string) =>
  text
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
/** The dish whose name is in the name of the file, such as "Butter Chicken (2).jpg". The longest name wins: "Dal Makhani" before "Dal". */
function dishOf(file: File, dishes: { id: number; name: string }[]) {
  const name = ` ${plain(file.name.replace(/\.\w+$/, ""))} `;
  return dishes.filter((dish) => name.includes(` ${plain(dish.name)} `)).sort((a, b) => b.name.length - a.name.length)[0]?.id ?? null;
}

function PhotoPreview({ file }: { file: File }) {
  const [url] = useState(() => URL.createObjectURL(file));
  return <img src={url} alt={t("The photo you chose")} className="size-28 rounded-md object-cover" />;
}

export function PhotosScreen() {
  const [chosen, setChosen] = useState<{ file: File; dish: number | null; wrong?: string }[]>([]);
  const [saved, setSaved] = useState(0);
  const save = useAct(async () => {
    const left: typeof chosen = [];
    let done = 0;
    for (const one of chosen) {
      if (!one.dish) continue;
      // One photo that is refused does not stop the others.
      await call("PUT", `menu/dishes/${one.dish}/photo`, one.file).then(
        () => done++,
        (error: Error) => left.push({ ...one, wrong: error.message }),
      );
    }
    setSaved(done);
    setChosen(left);
  });
  return (
    <Tool title={t("Many photos")}>
      {(menu) => {
        const dishes = menu.categories.flatMap((category) => category.dishes);
        const ready = chosen.filter((one) => one.dish).length;
        return (
          <div className="max-w-3xl">
            <p className="mb-5 text-muted-foreground">
              {t(
                "Choose many photos at once. Each goes to the dish whose name is in the name of its file, such as Butter Chicken.jpg. You see them first and can change the dish. A photo takes the place of the one before.",
              )}
            </p>
            <label className="mb-5 inline-flex min-h-8 cursor-pointer items-center rounded-md border border-border px-4 font-medium focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-primary hover:bg-secondary">
              {t("Choose photos")}
              <input
                type="file"
                multiple
                accept="image/jpeg,image/png,image/webp"
                className="sr-only"
                onChange={(event) => (setSaved(0), setChosen([...(event.target.files ?? [])].map((file) => ({ file, dish: dishOf(file, dishes) }))))}
              />
            </label>
            {saved > 0 && (
              <p role="status" className="mb-5 font-medium text-success">
                {t("Photos saved: {saved}", { saved })}
              </p>
            )}
            <ul className="mb-5 divide-y divide-border rounded-lg border border-border bg-card empty:hidden">
              {chosen.map(({ file, dish, wrong }, i) => (
                <li key={file.name + file.lastModified} className="flex flex-wrap items-center gap-4 px-4 py-3">
                  <PhotoPreview file={file} />
                  <div className="min-w-56 flex-1">
                    <Choice
                      label={file.name}
                      name={`dish-${i}`}
                      value={dish ?? ""}
                      onChange={(event) => setChosen(chosen.map((one, at) => (at === i ? { ...one, dish: Number(event.target.value) || null } : one)))}
                    >
                      <option value="">{t("Leave this photo out")}</option>
                      {dishes.map((one) => (
                        <option key={one.id} value={one.id}>
                          {one.name}
                        </option>
                      ))}
                    </Choice>
                    {wrong && (
                      <p role="alert" className="mt-1 text-destructive">
                        {wrong}
                      </p>
                    )}
                  </div>
                </li>
              ))}
            </ul>
            {chosen.length > 0 && (
              <Button kind="main" disabled={!ready || save.isPending} onClick={() => save.mutate()}>
                {save.isPending ? t("Saving") : t("Save {ready}", { ready: ready === 1 ? t("1 photo") : t("{n} photos", { n: ready }) })}
              </Button>
            )}
          </div>
        );
      }}
    </Tool>
  );
}

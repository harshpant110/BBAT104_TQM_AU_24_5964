import { useState } from "react";
import { call, type FoodType } from "../api";
import { ALLERGENS } from "../dishes";
import { useAct, useLive } from "../live";
import { Actions, Check, Dialog, Field, FoodMark, Form, Loading, PageHead, Problem } from "../ui";

type Row = { id: number; name: string; category: string; food_type: FoodType; allergens: string[]; options: { id: number; name: string; group: string; allergens: string[] }[] };
type List = { allergens: { code: string; name: string }[]; dishes: Row[] };
const named = (codes: string[]) => codes.map((code) => ALLERGENS[code]?.[0] ?? code).join(", ");

/** What is in each dish, declared by the people who cook it. */
export function AllergensScreen() {
  const { data, error } = useLive<List>("allergens");
  const [text, setText] = useState("");
  const [open, setOpen] = useState<Row | null>(null);
  if (!data) return <Loading error={error} />;
  const wanted = text.trim().toLowerCase();
  const shown = data.dishes.filter((dish) => `${dish.name} ${dish.category}`.toLowerCase().includes(wanted));
  const empty = data.dishes.filter((dish) => !dish.allergens.length && dish.options.every((option) => !option.allergens.length)).length;
  return (
    <>
      <PageHead title="Allergens">
        <p className="text-quiet">
          {empty} of {data.dishes.length} dishes have nothing declared
        </p>
      </PageHead>
      <p className="mb-5 max-w-2xl text-quiet">Guests see this on the menu, with whom it affects. For a dish with nothing declared they see nothing, so it does not say the dish is free of anything.</p>
      <div className="mb-5 max-w-md">
        <Field label="Find a dish" name="find" type="search" value={text} onChange={(event) => setText(event.target.value)} />
      </div>
      <ul className="divide-y divide-line rounded-lg border border-line bg-panel">
        {shown.map((dish) => (
          <li key={dish.id}>
            <button type="button" onClick={() => setOpen(dish)} className="grid w-full items-center gap-x-6 px-4 py-3 text-left hover:bg-raised sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
              <span className="flex items-center gap-2 font-medium">
                <FoodMark type={dish.food_type} /> {dish.name}
              </span>
              <span className={dish.allergens.length ? "" : "text-quiet"}>
                {named(dish.allergens) || "Nothing declared"}
                {dish.options
                  .filter((option) => option.allergens.length)
                  .map((option) => (
                    <span key={option.id} className="block text-base text-quiet">
                      {option.name}: {named(option.allergens)}
                    </span>
                  ))}
              </span>
            </button>
          </li>
        ))}
        {shown.length === 0 && <li className="px-4 py-3 text-quiet">No dish found.</li>}
      </ul>
      {open && <Declare key={open.id} dish={open} allergens={data.allergens} onClose={() => setOpen(null)} />}
    </>
  );
}

function Declare({ dish, allergens, onClose }: { dish: Row; allergens: List["allergens"]; onClose: () => void }) {
  const [own, setOwn] = useState(dish.allergens);
  const [options, setOptions] = useState<Record<number, string[]>>(() => Object.fromEntries(dish.options.map((option) => [option.id, option.allergens])));
  const save = useAct(() => call("PUT", `allergens/${dish.id}`, { dish: own, options }), onClose);
  const boxes = (codes: string[], set: (codes: string[]) => void) => (
    <div className="grid grid-cols-2 sm:grid-cols-3">
      {allergens.map(({ code, name }) => (
        <Check key={code} label={name} checked={codes.includes(code)} onChange={() => set(codes.includes(code) ? codes.filter((one) => one !== code) : [...codes, code])} />
      ))}
    </div>
  );
  return (
    <Dialog title={dish.name} onClose={onClose} wide>
      <Form className="grid gap-5" onSubmit={() => save.mutate()}>
        <fieldset>
          <legend className="font-semibold">In every plate</legend>
          {boxes(own, setOwn)}
        </fieldset>
        {dish.options.map((option) => (
          <details key={option.id} open={options[option.id]!.length > 0} className="border-t border-line pt-3">
            <summary className="min-h-8 font-semibold">
              Only with “{option.name}” <span className="font-normal text-quiet">{option.group}</span>
            </summary>
            {boxes(options[option.id]!, (codes) => setOptions({ ...options, [option.id]: codes }))}
          </details>
        ))}
        <Problem error={save.error} />
        <Actions onClose={onClose} busy={save.isPending} label="Save" />
      </Form>
    </Dialog>
  );
}

"use client";

import { AnimatePresence, MotionConfig, motion, useReducedMotion } from "motion/react";
import { useState } from "react";
import { setMailboxContacts } from "@/app/actions/admin";
import { ActionForm } from "@/app/components/action-form";
import { CheckList } from "@/app/components/check-list";
import { Section } from "@/app/components/section";
import { Choice } from "@/app/components/ui/choice";
import type { ContactsFor } from "@/lib/contacts";
import { t } from "@lingui/core/macro";

type Viewer = { id: string; name: string; email: string; sees: number };

/** Admin → a mailbox → Access: who finds its contacts as they write, besides the people who can open it. `people`: those who can't. */
export function MailboxContacts({ id, who, people }: { id: string; who: ContactsFor; people: Viewer[] }) {
  const [picked, setPicked] = useState(who);
  const still = useReducedMotion();
  const choices: [ContactsFor, string, string][] = [
    ["members", t({ id: "admin.contacts_members", message: "People with access to this mailbox" }), t({ id: "admin.contacts_members_hint", message: "The ones ticked above, and admins." })],
    ["everyone", t({ id: "admin.contacts_everyone", message: "Everyone here" }), t({ id: "admin.contacts_everyone_hint", message: "Anyone with an account on this GentleMail." })],
    ["people", t({ id: "admin.contacts_people", message: "People with access, and some others" }), t({ id: "admin.contacts_people_hint", message: "You choose who." })],
  ];
  return (
    <Section
      raised
      title={t({ id: "admin.contacts", message: "Who sees its contacts" })}
      description={t({ id: "admin.contacts_hint", message: "They see names, addresses, phones, companies and notes, never this mailbox's emails. Only people with access can change its contacts." })}
    >
      <ActionForm action={setMailboxContacts} submitLabel={t({ id: "admin.contacts_save", message: "Save" })}>
        <input type="hidden" name="id" value={id} />
        <div role="radiogroup" aria-label={t({ id: "admin.contacts", message: "Who sees its contacts" })} className="grid gap-2">
          {choices.map(([value, label, hint]) => (
            <Choice key={value} group="contacts_for" value={value} picked={picked === value} onPick={setPicked} name={label} hint={hint} />
          ))}
        </div>
        <MotionConfig reducedMotion="user">
          <AnimatePresence initial={false}>
            {picked === "people" && (
              <motion.div
                key="people"
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: "auto", opacity: 1 }}
                exit={{ height: 0, opacity: 0, transition: { duration: still ? 0 : 0.16 } }}
                transition={still ? { duration: 0 } : { duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
                className="overflow-hidden"
              >
                <CheckList
                  name="viewers"
                  items={people.map((u) => ({ value: u.id, label: u.name, sub: u.email }))}
                  checked={new Set(people.filter((u) => u.sees).map((u) => u.id))}
                  empty={t({ id: "admin.contacts_nobody", message: "Everyone with an account has access to this mailbox already." })}
                />
              </motion.div>
            )}
          </AnimatePresence>
        </MotionConfig>
      </ActionForm>
    </Section>
  );
}

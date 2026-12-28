"use client";

import { Send } from "lucide-react";
import { useState } from "react";
import { t } from "@lingui/core/macro";
import { testSendAction } from "@/app/actions/campaign-sending";
import { deleteBlockQuery, placeBlockQuery, saveBlockQuery, saveCampaignDesignQuery, uploadCampaignImageQuery, videoThumbnailQuery } from "@/app/actions/campaigns";
import { FormError, useServerAction } from "@/app/components/action-form";
import type { EditorVariable } from "@/app/components/campaigns/variable-picker";
import { Field } from "@/app/components/section";
import { Button } from "@/app/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/app/components/ui/dialog";
import { Input } from "@/app/components/ui/input";
import { type EmailDocument, type Words, wordsToSave } from "@/lib/campaigns/document";
import type { Footer, Person } from "@/lib/campaigns/render";
import { headerImageUrl } from "@/lib/campaigns/render";
import { deleteTestSetQuery, saveTestSetQuery } from "@/app/actions/campaign-test-sets";
import type { TestSet } from "@/lib/campaigns/test-values";
import { Builder } from ".";
import type { SavedBlock, Saver, TestChoice, Uploader } from "./types";

/*
 * The builder on a campaign (PRD 36, phase 2b): its design and each language's words saved through
 * saveCampaignDesignQuery a moment after each change, images uploaded through uploadCampaignImageQuery. The server
 * checks the Campaigns right and that it's still a draft at every call. Props only, all of them plain data.
 */

export type CampaignBuilderProps = {
  campaignId: string;
  /** This site's address (https://…): images in the email need a full address, as they will in the inbox. */
  origin: string;
  name: string;
  document: EmailDocument;
  words: Record<string, Words>;
  languages: string[];
  /** Languages whose saved words can't be read: left as they are by saves until they're written in the builder. */
  unreadable?: string[];
  defaultLanguage: string;
  person: Person;
  /** People it goes to, to see it as each of them gets it. */
  people?: Person[];
  footers: Record<string, Footer>;
  subject: string;
  preview: string;
  fields: EditorVariable[];
  /** The person's own address, to send a test to. */
  email: string;
  savedBlocks: SavedBlock[];
  /** Its kept test value sets (PRD 37). */
  testSets?: TestSet[];
};

export function CampaignBuilder(p: CampaignBuilderProps) {
  const [testing, setTesting] = useState<null | { saveNow: () => Promise<boolean>; test?: TestChoice }>(null);
  const save: Saver = async ({ doc, words }) => {
    const r = await saveCampaignDesignQuery({ id: p.campaignId, document: doc, words: wordsToSave(words, p.languages, p.defaultLanguage, p.unreadable), defaultLanguage: p.defaultLanguage });
    return r.ok ? { ok: true } : r;
  };
  const upload: Uploader = async (file) => {
    const form = new FormData();
    form.set("id", p.campaignId);
    form.set("image", file);
    return uploadCampaignImageQuery(form);
  };
  return (
    <>
      <Builder
        name={p.name}
        back={`/campaigns/${p.campaignId}`}
        document={p.document}
        words={p.words}
        languages={p.languages}
        defaultLanguage={p.defaultLanguage}
        person={p.person}
        people={p.people}
        footer={p.footers[p.defaultLanguage]}
        footers={p.footers}
        subject={p.subject}
        preview={p.preview}
        imageUrl={(image) => headerImageUrl(p.origin, p.campaignId, image)}
        fields={p.fields}
        save={save}
        upload={upload}
        thumbnail={(url) => videoThumbnailQuery({ id: p.campaignId, url })}
        savedBlocks={p.savedBlocks}
        saveBlock={(item, name) => saveBlockQuery({ campaignId: p.campaignId, item, name })}
        placeBlock={(blockId) => placeBlockQuery({ campaignId: p.campaignId, blockId })}
        deleteBlock={(id) => deleteBlockQuery(id)}
        onTestSend={(saveNow, test) => setTesting({ saveNow, test })}
        testSets={p.testSets}
        saveTestSet={(input) => saveTestSetQuery({ campaignId: p.campaignId, ...input })}
        deleteTestSet={(id) => deleteTestSetQuery({ campaignId: p.campaignId, id })}
      />
      <TestSendDialog campaignId={p.campaignId} email={p.email} saveNow={testing?.saveNow ?? null} test={testing?.test} onClose={() => setTesting(null)} />
    </>
  );
}

/** A test of what's on screen: saved first, so the test is the email as it stands. */
export function TestSendDialog({
  campaignId,
  email,
  saveNow,
  test,
  onClose,
}: {
  campaignId: string;
  email: string;
  /** Open while set. */
  saveNow: null | (() => Promise<boolean>);
  /** Test values to make it with (PRD 37): a kept set, or values typed in the builder. */
  test?: TestChoice;
  onClose: () => void;
}) {
  const [to, setTo] = useState(email);
  const send = useServerAction(
    async (addresses: string) => {
      if (saveNow && !(await saveNow()))
        return { ok: false as const, error: t({ id: "builder.test_not_saved", message: "The design couldn't be saved, so no test was sent. Try again in a moment." }) };
      return testSendAction(campaignId, addresses, test ? (test.set ? { set: test.set } : { values: test.values }) : undefined);
    },
    { onSuccess: onClose },
  );
  return (
    <Dialog
      open={!!saveNow}
      onOpenChange={(o) => {
        if (o) return;
        send.setError(null);
        onClose();
      }}
    >
      <DialogContent className="sm:max-w-md">
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            send.run(to);
          }}
        >
          <DialogHeader>
            <DialogTitle>{t({ id: "builder.test_title", message: "Send a test" })}</DialogTitle>
            <DialogDescription>
              {test
                ? t({ id: "builder.test_hint_values", message: `The email as it is now, made with the test values ${test.name}, to see it in a real inbox before anyone gets it.` })
                : t({ id: "builder.test_hint", message: "The email as it is now, to see it in a real inbox before anyone gets it." })}
            </DialogDescription>
          </DialogHeader>
          <Field label={t({ id: "campaigns.test_to", message: "Send a test to" })} hint={t({ id: "campaigns.test_to_hint", message: "Up to 5 addresses, separated by commas." })}>
            <Input variant="inset" value={to} onChange={(e) => setTo(e.target.value)} autoComplete="off" autoFocus />
          </Field>
          <FormError error={send.error} />
          <DialogFooter>
            <Button type="submit" variant="raised" disabled={send.pending || !to.trim()}>
              <Send />{" "}
              {send.pending
                ? t({ id: "common.working", message: "Working…" })
                : test
                  ? t({ id: "builder.test_send_as", message: `Send a test as ${test.name}` })
                  : t({ id: "campaigns.test_send", message: "Send test" })}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

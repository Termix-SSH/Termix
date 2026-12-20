import * as React from "react";
import { toast } from "sonner";
import { Button } from "@/components/button";
import { Checkbox } from "@/components/checkbox";
import { FormPage } from "@/components/form-page";
import { ErrorLine, FormRow } from "@/components/form-row";
import { Input } from "@/components/input";
import {
  AdvancedBlock,
  SectionCard,
  SectionColumns,
} from "@/components/section-card";

/** The form page every add and edit form uses: action row on top. */
export function FormPageSample() {
  const [tried, setTried] = React.useState(false);
  const [address, setAddress] = React.useState("");
  const error = tried && !address ? "An address is required." : undefined;
  return (
    <div className="flex h-dialog flex-col overflow-hidden rounded-card line-box">
      <FormPage
        title="Add host"
        actions={
          <>
            <Button variant="primary" onClick={() => setTried(true)}>
              Save and connect
            </Button>
            <Button onClick={() => setTried(true)}>Save</Button>
            <Button disabled={!address}>Test</Button>
          </>
        }
        status={error && <ErrorLine>Fix 1 problem to save</ErrorLine>}
        end={
          <Button variant="ghost" onClick={() => toast("Cancel")}>
            Cancel
          </Button>
        }
      >
        <SectionColumns
          side={
            <SectionCard title="Enabled tools">
              <label className="flex items-center gap-2 text-normal">
                <Checkbox defaultChecked />
                Terminal
              </label>
              <label className="flex items-center gap-2 text-normal">
                <Checkbox />
                Docker
              </label>
            </SectionCard>
          }
        >
          <SectionCard title="Connection">
            <FormRow label="IP or hostname" error={error}>
              <Input
                aria-label="IP or hostname"
                placeholder="10.0.0.1 or example.com"
                value={address}
                onChange={(event) => setAddress(event.target.value)}
              />
            </FormRow>
            <FormRow label="Port">
              <Input className="w-short-field" defaultValue="22" />
            </FormRow>
          </SectionCard>
          <SectionCard title="Authentication">
            <FormRow label="Username">
              <Input placeholder="root" />
            </FormRow>
            <AdvancedBlock title="Advanced authentication">
              <FormRow label="Key passphrase">
                <Input type="password" />
              </FormRow>
            </AdvancedBlock>
          </SectionCard>
        </SectionColumns>
      </FormPage>
    </div>
  );
}

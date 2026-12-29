const fs = require("node:fs/promises");

/**
 * Offers Termix in Open with and in the system's default apps. Windows
 * Installer takes these out again itself.
 */
function linkRegistry() {
  const classes = "Software\\Classes";
  const capabilities = "Software\\Termix\\Capabilities";
  /** @type {[string, string, string][]} */
  const values = [
    [capabilities, "ApplicationName", "Termix"],
    [
      capabilities,
      "ApplicationDescription",
      "Connect to and manage your servers from web, desktop and phone.",
    ],
    ["Software\\RegisteredApplications", "Termix", capabilities],
    [`${capabilities}\\FileAssociations`, ".rdp", "Termix.rdp"],
    ...["ssh", "rdp", "vnc"].map(
      (scheme) =>
        /** @type {[string, string, string]} */ ([
          `${capabilities}\\URLAssociations`,
          scheme,
          "Termix.link",
        ]),
    ),
    [`${classes}\\.rdp\\OpenWithProgids`, "Termix.rdp", "Termix"],
    // Only its name counts, the value is never read.
    [`${classes}\\Termix.link`, "URL Protocol", "Termix"],
  ];
  for (const [id, name] of [
    ["Termix.link", "Termix link"],
    ["Termix.rdp", "Remote Desktop file"],
  ]) {
    values.push(
      [`${classes}\\${id}`, "", name],
      [`${classes}\\${id}\\DefaultIcon`, "", "[#mainExecutable],0"],
      [
        `${classes}\\${id}\\shell\\open\\command`,
        "",
        "&quot;[#mainExecutable]&quot; &quot;%1&quot;",
      ],
    );
  }
  return values
    .map(
      ([key, name, value], index) =>
        `<RegistryValue Root="HKMU" Key="${key}"${name && ` Name="${name}"`} Type="string" Value="${value}"${index ? "" : ' KeyPath="yes"'}/>`,
    )
    .join("\n        ");
}

/**
 * A kind of link turned on in Settings is written by the app for one user,
 * so the installer does not know it. Taken out only when it still starts
 * this copy.
 */
const FORGET_LINKS =
  "for %s in (ssh rdp vnc termix) do reg query HKCU\\Software\\Classes\\%s\\shell\\open\\command /ve " +
  "| find /i &quot;[#mainExecutable]&quot; &amp;&amp; reg delete HKCU\\Software\\Classes\\%s /f";

/**
 * Windows Installer handles every loose file one by one. The package has about
 * 1,370. When a build stops here, leave files out in electron-builder.json
 * instead of raising this.
 */
const MAX_FILES = 1500;

/** Give the generated MSI shortcut its own optional component. */
module.exports = async function msiShortcuts(projectFile) {
  let xml = await fs.readFile(projectFile, "utf8");
  const shortcut = xml.match(/<Shortcut Id="desktopShortcut"[^>]*\/>/g);
  if (
    shortcut?.length !== 1 ||
    !xml.includes('<UIRef Id="WixUI_InstallDir"/>')
  ) {
    throw new Error(
      "Unexpected MSI template: desktop shortcut or assisted UI missing",
    );
  }
  const files = xml.match(/<File /g)?.length ?? 0;
  if (files > MAX_FILES) {
    throw new Error(
      `The MSI has ${files} loose files, the limit is ${MAX_FILES}`,
    );
  }
  const link = shortcut[0].replace(
    ' Advertise="yes"',
    ' Target="[#mainExecutable]"',
  );
  xml = xml.replace(shortcut[0], "");
  xml = xml.replace(
    '<ComponentGroupRef Id="ProductComponents"/>',
    '<ComponentGroupRef Id="ProductComponents"/>\n      <ComponentRef Id="TermixDesktopShortcut"/>\n      <ComponentRef Id="TermixLinks"/>',
  );
  xml = xml.replace(
    "</Product>",
    `
    <!-- No restore point. Windows took up to a minute for it and showed nothing. -->
    <Property Id="MSIFASTINSTALL" Value="1"/>
    <!-- Always write our own files. A beta's Termix.exe counts as newer than the
         stable one, which was then skipped and removed with the beta. -->
    <Property Id="REINSTALLMODE" Value="amus"/>
    <Property Id="TERMIX_DESKTOP_SHORTCUT" Value="1" Secure="yes"/>
    <DirectoryRef Id="DesktopFolder">
      <Component Id="TermixDesktopShortcut" Guid="*">
        <Condition>TERMIX_DESKTOP_SHORTCUT = "1"</Condition>
        ${link}
        <RegistryValue Root="HKMU" Key="Software\\Termix" Name="DesktopShortcut" Type="integer" Value="1" KeyPath="yes"/>
      </Component>
    </DirectoryRef>
    <DirectoryRef Id="APPLICATIONFOLDER">
      <Component Id="TermixLinks" Guid="*">
        ${linkRegistry()}
      </Component>
    </DirectoryRef>
    <CustomAction Id="TermixForgetLinks" Directory="TARGETDIR" ExeCommand="&quot;[SystemFolder]cmd.exe&quot; /d /c &quot;${FORGET_LINKS}&quot;" Execute="immediate" Return="ignore"/>
    <InstallExecuteSequence>
      <Custom Action="TermixForgetLinks" Before="RemoveFiles">REMOVE="ALL" AND NOT UPGRADINGPRODUCTCODE</Custom>
    </InstallExecuteSequence>
    <UI>
      <Dialog Id="TermixShortcutDlg" Width="370" Height="270" Title="[ProductName] Setup">
        <Control Id="Title" Type="Text" X="15" Y="15" Width="340" Height="30" Text="Choose shortcuts"/>
        <Control Id="DesktopShortcut" Type="CheckBox" X="20" Y="65" Width="320" Height="20" Property="TERMIX_DESKTOP_SHORTCUT" CheckBoxValue="1" Text="Create a desktop shortcut"/>
        <Control Id="Back" Type="PushButton" X="180" Y="243" Width="56" Height="17" Text="Back">
          <Publish Event="NewDialog" Value="InstallDirDlg">WixAppFolder = "WixPerMachineFolder"</Publish>
          <Publish Event="NewDialog" Value="InstallScopeDlg">WixAppFolder = "WixPerUserFolder"</Publish>
        </Control>
        <Control Id="Next" Type="PushButton" X="236" Y="243" Width="56" Height="17" Default="yes" Text="Next">
          <Publish Event="NewDialog" Value="VerifyReadyDlg">1</Publish>
        </Control>
        <Control Id="Cancel" Type="PushButton" X="304" Y="243" Width="56" Height="17" Cancel="yes" Text="Cancel">
          <Publish Event="SpawnDialog" Value="CancelDlg">1</Publish>
        </Control>
      </Dialog>
    </UI>
  </Product>`,
  );
  xml = xml.replace(
    /(<Publish Dialog="InstallScopeDlg" Control="Next" Event="NewDialog" Value=")VerifyReadyDlg/g,
    "$1TermixShortcutDlg",
  );
  // WixUI_InstallDir also goes to VerifyReadyDlg at Order 4 once the folder
  // is valid, and the last true NewDialog wins, so route after it.
  xml = xml.replace(
    /<Publish Dialog="InstallDirDlg" Control="Next" Event="NewDialog" Value="VerifyReadyDlg" Order="\d+">1<\/Publish>/g,
    '<Publish Dialog="InstallDirDlg" Control="Next" Event="NewDialog" Value="TermixShortcutDlg" Order="5">WIXUI_DONTVALIDATEPATH OR WIXUI_INSTALLDIR_VALID="1"</Publish>',
  );
  xml = xml.replace(
    /(<Publish Dialog="VerifyReadyDlg" Control="Back" Event="NewDialog" Value=")InstallScopeDlg/g,
    "$1TermixShortcutDlg",
  );
  if (
    (xml.match(/Value="TermixShortcutDlg"/g) || []).length !== 3 ||
    !xml.includes('<ComponentRef Id="TermixDesktopShortcut"/>')
  ) {
    throw new Error("Unexpected MSI template: shortcut dialog routing missing");
  }
  await fs.writeFile(projectFile, xml);
};

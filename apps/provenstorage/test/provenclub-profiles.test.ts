import { afterEach, describe, expect, it } from "vitest";
import { ClubPage } from "../src/provenclub/page.js";
import type { ClubIO, ProfileSharing } from "../src/provenclub/io.js";
import type { ClubView } from "../src/provenclub/core.js";

const A = "0xaAaAaAaaAaAaAaaAaAAAAAAAAaaaAaAaAaaAaaAa" as const;
const B = "0xbBbBBBBbbBBBbbbBbbBbbbbBBbBbbbbBbBbbBBbB" as const;
const tick = () => new Promise((r) => setTimeout(r, 0));

function fakeIO(): ClubIO & { state: ProfileSharing; accepted: string[] } {
  const club: ClubView = { id: 1n, name: "Club One", creator: A, nonce: 0n, members: [A, B], admins: [A] };
  const io = {
    mode: "live" as const,
    chainId: 314159,
    contract: A,
    state: { on: false, accepted: [] } as ProfileSharing,
    accepted: [] as string[],
    peek: async () => A,
    connect: async () => A,
    listClubs: async () => [club],
    getClub: async () => club,
    createClub: async () => 1n,
    addMember: async () => {},
    removeMember: async () => {},
    addAdmin: async () => {},
    removeAdmin: async () => {},
    signRemoval: async () => "0x" as const,
    submitRemoval: async () => {},
    profileSharing: async () => io.state,
    turnOnProfiles: async () => void (io.state = { on: true, accepted: [] }),
    acceptProfileLink: async (_c: ClubView, link: string) => {
      io.accepted.push(link);
      io.state = { on: true, accepted: [...io.state.accepted, B] };
      return B;
    },
  };
  return io;
}

describe("ProvenClub profile sharing", () => {
  afterEach(() => (document.body.innerHTML = ""));

  it("admin turns sharing on and accepts a member's club link", async () => {
    const root = document.body.appendChild(document.createElement("div"));
    const io = fakeIO();
    await new ClubPage(root, io).start();
    root.querySelector<HTMLButtonElement>("[data-testid=provenclub-club]")!.click();
    await tick();
    expect(root.querySelector("[data-testid=provenclub-profiles]")!.textContent).toContain("Off.");
    root.querySelector<HTMLButtonElement>("[data-testid=provenclub-profiles-on]")!.click();
    await tick();
    await tick();
    expect(root.querySelector("[data-testid=provenclub-profiles-accepted]")!.textContent).toContain("0 accepted");
    const input = root.querySelector<HTMLInputElement>("[data-testid=provenclub-profile-link]")!;
    input.value = `https://cal.scionbase.ai/person/?id=${B.toLowerCase()}&mk=0x1#v=pg1`;
    input.form!.requestSubmit();
    await tick();
    await tick();
    expect(io.accepted).toHaveLength(1);
    expect(root.querySelector("[data-testid=provenclub-notice]")!.textContent).toContain("club members can now see their profile");
    expect(root.querySelector("[data-testid=provenclub-profiles-accepted]")!.textContent).toContain("1 accepted");
  });
});

import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_PICTURE_BYTES, pictureMessages, pictureType } from "../../shared/picture-file";
import type { ProfilePictures } from "../../shared/profile-pictures";
import { KEEP_MS, useLoadProfilePictures, useShowPictures } from "../../src/app/profile-pictures";
import { clearLoaded, queryClient } from "../../src/app/queryClient";
import { PersonAvatar } from "../../src/components/shared/person-avatar";
import { RecordBubble } from "../../src/components/shared/record-bubble";
import { clampCrop, startCrop } from "../../src/features/staff/crop-square";
import { openPicture } from "../../src/features/staff/picture-crop";
import { ProfileHeader } from "../../src/features/staff/profile-header";
import { profilePicturesApi } from "../../src/services/profile-pictures";
import { jpegOf, pngOf } from "../fixtures/pictures";

// Everyone's profile pictures in the circles that show them, the switch that
// turns them off, and the menu under a person's own. Invented people only.
const dana = "a5000000-0000-4000-8000-000000000001";
const eli = "a5000000-0000-4000-8000-000000000002";
const picture = "b5000000-0000-4000-8000-000000000001";

// jsdom's files can't be read this way.
Blob.prototype.arrayBuffer = function arrayBuffer(this: Blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error!);
    reader.readAsArrayBuffer(this);
  });
};

let list: ProfilePictures;
let made = 0;
const revoked: string[] = [];
beforeEach(() => {
  list = { show: true, pictures: { [dana]: picture } };
  made = 0;
  revoked.length = 0;
  URL.createObjectURL = vi.fn(() => `blob:picture-${(made += 1)}`);
  URL.revokeObjectURL = vi.fn((url: string) => { revoked.push(url); });
  vi.spyOn(profilePicturesApi, "list").mockImplementation(async () => list);
  vi.spyOn(profilePicturesApi, "file").mockImplementation(async () => new Blob([jpegOf(8, 8)]));
  vi.spyOn(profilePicturesApi, "show").mockImplementation(async (show) => (list = { ...list, show }));
  vi.spyOn(profilePicturesApi, "remove").mockImplementation(async () => ({ pictureId: null }));
});
afterEach(() => {
  vi.useRealTimers();
  clearLoaded();
  vi.restoreAllMocks();
});

function Shell({ children }: { children: React.ReactNode }) {
  useLoadProfilePictures();
  const [show, choose] = useShowPictures();
  return <>{children}<button type="button" onClick={() => void choose(!show).catch(() => undefined)}>Switch</button></>;
}
const inShell = (children: React.ReactNode) =>
  render(<QueryClientProvider client={queryClient}><MemoryRouter><Shell>{children}</Shell></MemoryRouter></QueryClientProvider>);

describe("a person's circle", () => {
  it("shows their picture under their name in the same circle, and initials for who has none", async () => {
    inShell(<><PersonAvatar id={dana} name="Dana Fox" /><PersonAvatar id={eli} name="Eli Moss" /></>);
    const image = await screen.findByRole("img", { name: "Dana Fox" });
    expect(image).toHaveAttribute("src", "blob:picture-1");
    expect(image.parentElement).toHaveClass("avatar");
    expect(image.parentElement).not.toHaveTextContent("DF");
    expect(screen.getByText("EM")).toHaveClass("avatar");
  });

  it("fetches a picture once for every circle that shows it, and lets it go a while after the last one", async () => {
    const view = inShell(<><PersonAvatar id={dana} name="Dana Fox" /><PersonAvatar id={dana} name="Dana Fox" /></>);
    expect(await screen.findAllByRole("img", { name: "Dana Fox" })).toHaveLength(2);
    expect(profilePicturesApi.file).toHaveBeenCalledTimes(1);
    vi.useFakeTimers();
    view.unmount();
    expect(revoked).toEqual([]);
    vi.advanceTimersByTime(KEEP_MS);
    expect(revoked).toEqual(["blob:picture-1"]);
  });

  it("goes back to initials when the picture can't be loaded or drawn", async () => {
    vi.mocked(profilePicturesApi.file).mockRejectedValueOnce(new Error("gone"));
    const view = inShell(<PersonAvatar id={dana} name="Dana Fox" />);
    await waitFor(() => expect(profilePicturesApi.file).toHaveBeenCalled());
    expect(await screen.findByText("DF")).toBeInTheDocument();
    view.unmount();
    inShell(<PersonAvatar id={dana} name="Dana Fox" />);
    fireEvent.error(await screen.findByRole("img", { name: "Dana Fox" }));
    expect(await screen.findByText("DF")).toBeInTheDocument();
    expect(screen.queryByRole("img")).toBeNull();
  });

  it("shows initials for everyone with Show Profile Pictures off, and pictures again when it is on", async () => {
    inShell(<><PersonAvatar id={dana} name="Dana Fox" /><RecordBubble kind="person" to={`/staff/${dana}`}>Dana Fox</RecordBubble></>);
    expect(await screen.findAllByRole("img")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Switch" }));
    expect(screen.queryByRole("img")).toBeNull();
    expect(screen.getByText("DF")).toBeInTheDocument();
    expect(document.querySelector(".avatar-picture")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Switch" }));
    expect(await screen.findByRole("img", { name: "Dana Fox" })).toBeInTheDocument();
    expect(profilePicturesApi.show).toHaveBeenLastCalledWith(true);
  });

  it("puts the switch back when it can't be saved", async () => {
    vi.mocked(profilePicturesApi.show).mockRejectedValueOnce(new Error("offline"));
    inShell(<PersonAvatar id={dana} name="Dana Fox" />);
    await screen.findByRole("img");
    fireEvent.click(screen.getByRole("button", { name: "Switch" }));
    expect(await screen.findByRole("img", { name: "Dana Fox" })).toBeInTheDocument();
  });

  it("shows initials outside the app's shell, as on a printed page, and nothing of the last person's after sign-out", async () => {
    const view = inShell(<PersonAvatar id={dana} name="Dana Fox" />);
    await screen.findByRole("img");
    view.unmount();
    const print = render(<PersonAvatar id={dana} name="Dana Fox" />);
    expect(screen.getByText("DF")).toBeInTheDocument();
    print.unmount();
    act(() => clearLoaded());
    expect(revoked).toEqual(["blob:picture-1"]);
  });
});

describe("the picture in a profile's header", () => {
  const header = (over: { own: boolean; manage: boolean }, id = dana) =>
    inShell(<ProfileHeader pageKey="staff.detail" id={id} name="Dana Fox" titleAside={null} {...over} />);
  const menu = async (name: string) => {
    fireEvent.click(await screen.findByRole("combobox", { name }));
    return screen.getAllByRole("option").map((option) => option.textContent);
  };

  it("offers a person their own Upload Picture, and Remove Picture only when they have one", async () => {
    list = { show: true, pictures: {} };
    const view = header({ own: true, manage: false });
    expect(await menu("Your Profile Picture")).toEqual(["Upload Picture"]);
    view.unmount();
    clearLoaded();
    list = { show: false, pictures: { [dana]: picture } };
    header({ own: true, manage: false });
    await waitFor(() => expect(profilePicturesApi.list).toHaveBeenCalledTimes(2));
    await waitFor(async () => expect(queryClient.getQueryData(["profile-pictures"])).toBeTruthy());
    expect(await menu("Your Profile Picture")).toEqual(["Upload Picture", "Remove Picture"]);
  });

  it("offers whoever manages users only Remove Picture on someone else's, and anyone else nothing", async () => {
    const view = header({ own: false, manage: false });
    expect(await screen.findByRole("img", { name: "Dana Fox" })).toBeInTheDocument();
    expect(screen.queryByRole("combobox")).toBeNull();
    view.unmount();
    header({ own: false, manage: true });
    expect(await menu("Dana Fox's Profile Picture")).toEqual(["Remove Picture"]);
    fireEvent.click(screen.getByRole("option", { name: "Remove Picture" }));
    fireEvent.click(await screen.findByRole("button", { name: "Remove Picture" }));
    await waitFor(() => expect(profilePicturesApi.remove).toHaveBeenCalledWith(dana));
    // Initials again, and nothing left to press.
    expect(await screen.findByText("DF")).toBeInTheDocument();
    expect(screen.queryByRole("combobox")).toBeNull();
  });

  it("says plainly why a file can't be a picture, and changes nothing", async () => {
    header({ own: true, manage: false });
    await screen.findByRole("img", { name: "Dana Fox" });
    const choose = (file: File) => fireEvent.change(screen.getByLabelText("Profile Picture File"), { target: { files: [file] } });
    choose(new File([new Uint8Array(MAX_PICTURE_BYTES + 1)], "wide.png", { type: "image/png" }));
    expect(await screen.findByText(pictureMessages.tooLarge)).toBeInTheDocument();
    choose(new File(["%PDF-1.7 a synthetic document"], "picture.png", { type: "image/png" }));
    expect(await screen.findByText(pictureMessages.notAPicture)).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Dana Fox" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("choosing a picture", () => {
  it("knows a JPEG, PNG or WebP by its first bytes, whatever it is called", async () => {
    expect(pictureType(jpegOf(10, 10))).toBe("image/jpeg");
    expect(pictureType(pngOf(2, 2))).toBe("image/png");
    expect(pictureType(new TextEncoder().encode("RIFF0000WEBPVP8 "))).toBe("image/webp");
    expect(pictureType(new TextEncoder().encode("GIF89a synthetic"))).toBeNull();
    expect(pictureType(new Uint8Array(3))).toBeNull();
  });

  it("refuses one the browser can't draw and lets its address go", async () => {
    HTMLImageElement.prototype.decode = () => Promise.reject(new Error("broken"));
    await expect(openPicture(new File([jpegOf(10, 10)], "broken.jpg"))).rejects.toThrow(pictureMessages.unreadable);
    expect(revoked).toEqual(["blob:picture-1"]);
  });

  it("starts with the largest square in the middle and never leaves the picture", () => {
    expect(startCrop(1200, 800)).toEqual({ side: 800, x: 200, y: 0 });
    expect(clampCrop({ side: 400, x: -50, y: 900 }, 1200, 800)).toEqual({ side: 400, x: 0, y: 400 });
  });
});

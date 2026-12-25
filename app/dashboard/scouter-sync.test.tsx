import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import ScouterSync from "./scouter-sync";

const { refresh, invalidateQueries, useMutation } = vi.hoisted(() => ({
  refresh: vi.fn(), invalidateQueries: vi.fn(), useMutation: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("@tanstack/react-query", () => ({
  useIsMutating: () => 0, useQueryClient: () => ({ invalidateQueries }), useMutation,
}));
beforeEach(() => { vi.clearAllMocks(); useMutation.mockReturnValue({ isPending: false }); });

it("refreshes server-rendered dashboard rows and the profile after a sync settles, including partial failures", async () => {
  renderToStaticMarkup(<ScouterSync login="EmmanuelAjogu" hasPat />);
  const options = useMutation.mock.calls[0][0];
  await options.onSettled(undefined, new Error("Partial sync failure"));
  expect(refresh).toHaveBeenCalledOnce();
  expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: ["admin", "scouter", "EmmanuelAjogu"] });
});

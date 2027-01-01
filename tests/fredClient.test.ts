import { describe, expect, it, vi } from "vitest";
import axios from "axios";
import {
  buildFredUrl,
  fetchFredSeries,
  parseFredResponse,
  stateFredSeries,
} from "../src/services/fredClient.js";

describe("buildFredUrl", () => {
  it("builds URL with required parameters", () => {
    const url = buildFredUrl("TXUR", {
      start: "2023-01-01",
      end: "2025-01-01",
    });
    expect(url).toContain("series_id=TXUR");
    expect(url).toContain("observation_start=2023-01-01");
    expect(url).toContain("observation_end=2025-01-01");
    expect(url).toContain("file_type=json");
    expect(url).toContain("api.stlouisfed.org/fred/series/observations");
    expect(url).not.toContain("api_key");
  });

  it("includes api_key when provided", () => {
    const url = buildFredUrl("UNRATE", {
      start: "2023-01-01",
      end: "2025-01-01",
      apiKey: "abc123",
    });
    expect(url).toContain("api_key=abc123");
    expect(url).toContain("series_id=UNRATE");
  });
});

describe("parseFredResponse", () => {
  it("parses normal observation data", () => {
    const raw = {
      observations: [
        { date: "2024-01-01", value: "3.7" },
        { date: "2024-02-01", value: "3.9" },
        { date: "2024-03-01", value: "4.1" },
      ],
    };
    const result = parseFredResponse(raw);
    expect(result).toHaveLength(3);
    expect(result[0]).toEqual({ date: "2024-01-01", value: 3.7 });
    expect(result[1]).toEqual({ date: "2024-02-01", value: 3.9 });
    expect(result[2]).toEqual({ date: "2024-03-01", value: 4.1 });
  });

  it("filters out missing values (FRED '.' sentinel)", () => {
    const raw = {
      observations: [
        { date: "2024-01-01", value: "3.7" },
        { date: "2024-02-01", value: "." },
        { date: "2024-03-01", value: "4.1" },
      ],
    };
    const result = parseFredResponse(raw);
    expect(result).toHaveLength(2);
    expect(result[0].date).toBe("2024-01-01");
    expect(result[1].date).toBe("2024-03-01");
  });

  it("returns empty array for empty observations", () => {
    expect(parseFredResponse({ observations: [] })).toEqual([]);
  });

  it("returns empty array for missing observations key", () => {
    expect(parseFredResponse({})).toEqual([]);
  });

  it("returns empty array for non-object input", () => {
    expect(parseFredResponse(null)).toEqual([]);
    expect(parseFredResponse("string")).toEqual([]);
    expect(parseFredResponse(42)).toEqual([]);
  });

  it("skips entries with non-string date or value", () => {
    const raw = {
      observations: [
        { date: "2024-01-01", value: "3.7" },
        { date: 123, value: "3.9" },
        { date: "2024-03-01", value: 4.1 },
        { date: "2024-04-01", value: "NaN-text" },
      ],
    };
    const result = parseFredResponse(raw);
    // Only the first entry has valid string date + parseable string value
    expect(result).toHaveLength(1);
    expect(result[0]).toEqual({ date: "2024-01-01", value: 3.7 });
  });
});

describe("stateFredSeries", () => {
  it("returns correct series IDs for a state", () => {
    const result = stateFredSeries("TX");
    expect(result).toEqual({
      unemployment: "TXUR",
      gdp: "TXNGSP",
    });
  });

  it("uppercases lowercase input", () => {
    const result = stateFredSeries("ca");
    expect(result).toEqual({
      unemployment: "CAUR",
      gdp: "CANGSP",
    });
  });

  it("handles mixed case input", () => {
    const result = stateFredSeries("Ny");
    expect(result).toEqual({
      unemployment: "NYUR",
      gdp: "NYNGSP",
    });
  });
});

describe("fetchFredSeries", () => {
  it("forwards AbortSignal to axios.get", async () => {
    const getSpy = vi.spyOn(axios, "get").mockResolvedValueOnce({
      data: { observations: [{ date: "2024-01-01", value: "3.7" }] },
    });
    const controller = new AbortController();

    try {
      const result = await fetchFredSeries("UNRATE", "2024-01-01", "2024-12-31", {
        signal: controller.signal,
      });
      expect(result).toEqual([{ date: "2024-01-01", value: 3.7 }]);
      expect(getSpy).toHaveBeenCalledWith(
        expect.stringContaining("series_id=UNRATE"),
        expect.objectContaining({ signal: controller.signal }),
      );
    } finally {
      getSpy.mockRestore();
    }
  });

  it("rejects immediately without calling axios when signal is already aborted", async () => {
    const getSpy = vi.spyOn(axios, "get");
    const controller = new AbortController();
    controller.abort();

    try {
      await expect(
        fetchFredSeries("UNRATE", "2024-01-01", "2024-12-31", {
          signal: controller.signal,
        }),
      ).rejects.toThrow("FRED API request was canceled before it started.");
      expect(getSpy).not.toHaveBeenCalled();
    } finally {
      getSpy.mockRestore();
    }
  });

  it("normalizes in-flight Axios ERR_CANCELED errors when aborted", async () => {
    const getSpy = vi.spyOn(axios, "get").mockImplementationOnce(
      (_url, config) =>
        new Promise((_resolve, reject) => {
          const signal = config?.signal as AbortSignal | undefined;
          signal?.addEventListener(
            "abort",
            () => reject(Object.assign(new Error("canceled"), { code: "ERR_CANCELED" })),
            { once: true },
          );
        }),
    );
    const controller = new AbortController();

    try {
      const pending = fetchFredSeries("UNRATE", "2024-01-01", "2024-12-31", {
        signal: controller.signal,
      });
      controller.abort();

      await expect(pending).rejects.toThrow("FRED API request was canceled.");
    } finally {
      getSpy.mockRestore();
    }
  });

  it("normalizes DOMException AbortError rejections", async () => {
    const getSpy = vi
      .spyOn(axios, "get")
      .mockRejectedValueOnce(new DOMException("The operation was aborted.", "AbortError"));

    try {
      await expect(
        fetchFredSeries("UNRATE", "2024-01-01", "2024-12-31"),
      ).rejects.toThrow("FRED API request was canceled.");
    } finally {
      getSpy.mockRestore();
    }
  });

  it("preserves non-abort upstream errors", async () => {
    const upstreamErr = new Error("Request failed with status code 500");
    const getSpy = vi.spyOn(axios, "get").mockRejectedValueOnce(upstreamErr);

    try {
      await expect(
        fetchFredSeries("UNRATE", "2024-01-01", "2024-12-31"),
      ).rejects.toBe(upstreamErr);
    } finally {
      getSpy.mockRestore();
    }
  });
});

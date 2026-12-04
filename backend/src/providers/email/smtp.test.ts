import { describe, expect, it } from "vitest";
import { isPrivateAddress } from "./smtp.js";

describe("isPrivateAddress", () => {
  it("flags loopback, private, link-local and CGNAT addresses", () => {
    for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "fd00::1", "fe80::1", "::ffff:127.0.0.1"]) {
      expect(isPrivateAddress(ip), ip).toBe(true);
    }
  });

  it("allows public addresses", () => {
    for (const ip of ["8.8.8.8", "172.32.0.1", "142.250.180.5", "2a00:1450:4009:81f::200e"]) {
      expect(isPrivateAddress(ip), ip).toBe(false);
    }
  });
});

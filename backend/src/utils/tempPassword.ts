import { randomInt } from "node:crypto";

/** A readable temporary password: 12 characters without look-alikes (0/O, 1/l/I). */
export function tempPassword() {
  const chars = "ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";
  return Array.from({ length: 12 }, () => chars[randomInt(chars.length)]).join("");
}

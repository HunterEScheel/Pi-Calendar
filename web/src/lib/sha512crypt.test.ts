import { expect, test } from "vitest";
import { sha512crypt } from "./sha512crypt";

// Expected values from: openssl passwd -6 -salt <salt> <password>
test("matches openssl passwd -6", async () => {
  expect(await sha512crypt("Hello world!", "saltstring")).toBe(
    "$6$saltstring$svn8UoSVapNtMuq1ukKS4tPQd8iKwSMHWjl/O817G3uBnIFNjnQJuesI68u4OTLiBFdcbYEdFCoEOfaS35inz1",
  );
});

test("password longer than 64 bytes, 16-char salt", async () => {
  expect(await sha512crypt("correct horse battery staple, long enough to pass sixty-four bytes of input!!", "Ab12Cd34Ef56Gh78")).toBe(
    "$6$Ab12Cd34Ef56Gh78$fxlkObDA3H6X9CJ73NTVX2DrLV3G5UTq8iJ4i2Ey.TmJz/aBVEQ34vZN8s3q0trJkGZaI.tfrfQj0fhJ/ZObD/",
  );
});

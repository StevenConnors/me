# Retired route failure cases

- A retired public page or API still serves content or accepts writes instead of returning 404.
- An anonymous POST to the retired `/api/byFolder` Cloudinary proxy still lists account assets (including `private` or `authenticated` types) instead of returning 404.
- Public navigation or concept pages still link to the retired route at desktop or 390 px widths.
- The home page or remaining concept navigation stops working after route removal.
- Removing the route adds client JavaScript or runtime errors to remaining pages.

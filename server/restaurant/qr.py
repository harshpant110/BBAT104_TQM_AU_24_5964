import segno


def qr_code(link):
    """A QR code as a picture that a page can show as it is."""
    return segno.make(link, error="m").svg_data_uri(scale=8, border=3, light="#fff")

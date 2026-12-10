"""Compile the ICO into an amd64 COFF resource object consumed by Go."""

from pathlib import Path
from struct import pack, unpack_from
import sys


def resource_object(ico):
    _, file_type, count = unpack_from("<HHH", ico)
    if file_type != 1 or not count:
        raise ValueError("An ICO file with at least one image is required")

    images = []
    icon_group = bytearray(pack("<HHH", 0, 1, count))
    for index in range(count):
        entry = unpack_from("<BBBBHHII", ico, 6 + index * 16)
        length, offset = entry[-2:]
        images.append(ico[offset:offset + length])
        icon_group += pack("<BBBBHHIH", *entry[:-1], index + 1)

    leaves = images + [icon_group]
    resource = bytearray()

    def directory(entries):
        resource.extend(pack("<IIHHHH", 0, 0, 0, 0, 0, len(entries)))
        for identifier, target in entries:
            resource.extend(pack("<II", identifier, target))

    icon_type_at = 32
    group_type_at = icon_type_at + 16 + 8 * count
    languages_at = group_type_at + 24
    data_at = languages_at + 24 * len(leaves)
    flag = 1 << 31
    directory([(3, flag | icon_type_at), (14, flag | group_type_at)])
    directory([(index + 1, flag | (languages_at + 24 * index)) for index in range(count)])
    directory([(1, flag | (languages_at + 24 * count))])
    for index in range(len(leaves)):
        directory([(1033, data_at + 16 * index)])

    image_at = data_at + 16 * len(leaves)
    padded = bytearray()
    relocations = bytearray()
    for index, blob in enumerate(leaves):
        resource.extend(pack("<IIII", image_at + len(padded), len(blob), 0, 0))
        relocations.extend(pack("<IIH", data_at + 16 * index, 0, 3))
        padded.extend(blob)
        padded.extend(bytes(-len(padded) % 4))
    resource.extend(padded)

    name = b".rsrc"
    relocations_at = 60 + len(resource)
    symbols_at = relocations_at + len(relocations)
    header = pack("<HHIIIHH", 0x8664, 1, 0, symbols_at, 1, 0, 0x104)
    section = pack("<8sIIIIIIHHI", name, 0, 0, len(resource), 60, relocations_at, 0, len(leaves), 0, 0x40000040)
    symbol = pack("<8sIhHBB", name, 0, 1, 0, 3, 0)
    return header + section + resource + relocations + symbol + pack("<I", 4)


if __name__ == "__main__":
    Path(sys.argv[2]).write_bytes(resource_object(Path(sys.argv[1]).read_bytes()))

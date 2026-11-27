import os

from .store import migrate

if __name__ == "__main__":
    migrate(os.environ["ROOTBOX_DATABASE_URL"])

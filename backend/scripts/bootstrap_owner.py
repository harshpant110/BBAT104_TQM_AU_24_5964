import getpass
import re
from uuid import uuid4

from sqlalchemy import select, text
from sqlalchemy.exc import IntegrityError

from app.core.security import hash_password
from app.db.session import SessionLocal
from app.models.domain import Role, User

ADVISORY_LOCK_KEY = 842061206


def main() -> None:
    print("=== First Owner Account Bootstrap ===")
    print("This utility creates the first Owner account only.\n")

    full_name = input("Full name: ").strip()
    username = input("Username: ").strip()
    email = input("Email: ").strip().lower()

    if not 2 <= len(full_name) <= 150:
        print("ERROR: Full name must be 2–150 characters.")
        return

    if not re.fullmatch(r"[A-Za-z0-9_.-]{3,80}", username):
        print(
            "ERROR: Username must be 3–80 characters and contain only "
            "letters, numbers, _, . or -."
        )
        return

    if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email) or len(email) > 255:
        print("ERROR: Enter a valid email address.")
        return

    password = getpass.getpass("Password (12–128 characters): ")
    confirmation = getpass.getpass("Confirm password: ")

    if not 12 <= len(password) <= 128:
        print("ERROR: Password must be 12–128 characters.")
        return

    if password != confirmation:
        print("ERROR: Passwords do not match.")
        return

    if input("\nType CREATE FIRST OWNER to continue: ").strip() != "CREATE FIRST OWNER":
        print("Cancelled.")
        return

    try:
        with SessionLocal() as db:
            with db.begin():
                # Serialize bootstrap attempts on PostgreSQL.
                db.execute(
                    text("SELECT pg_advisory_xact_lock(:lock_key)"),
                    {"lock_key": ADVISORY_LOCK_KEY},
                )

                existing_owner = db.scalar(
                    select(User.id).where(User.is_owner.is_(True)).limit(1)
                )
                if existing_owner is not None:
                    print("ERROR: An Owner account already exists. Bootstrap refused.")
                    return

                role = db.scalar(
                    select(Role).where(Role.name == "Owner")
                )
                if role is None:
                    print("ERROR: Owner role is missing. Run the RBAC seeder first.")
                    return

                existing_account = db.scalar(
                    select(User.id).where(
                        (User.username == username)
                        | (User.email == email)
                    ).limit(1)
                )
                if existing_account is not None:
                    print("ERROR: Username or email is already registered.")
                    return

                owner = User(
                    id=uuid4(),
                    role_id=role.id,
                    username=username,
                    email=email,
                    password_hash=hash_password(password),
                    full_name=full_name,
                    is_active=True,
                    is_owner=True,
                )
                db.add(owner)
                db.flush()

                owner_id = owner.id

        print("\nSUCCESS: First Owner account created.")
        print(f"Username: {username}")
        print(f"Owner ID: {owner_id}")
        print("You can now sign in through the application.")

    except IntegrityError:
        print("ERROR: Account creation conflicted with an existing username or email.")
    finally:
        password = ""
        confirmation = ""


if __name__ == "__main__":
    main()
